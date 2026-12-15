// MOMENTUM phone notifications (Supabase Edge Function "momentum-push").
// Runs every 5 minutes (scheduled by the Setup SQL). It sends:
//   - medicine dose reminders at their time (neutral wording: name, dose, note)
//   - task reminders at their time (skipped on rest days)
//   - an 8 pm "keep your streak" nudge if nothing was done today
//   - announcements an admin marked "also send to phones"
//   - "MOMENTUM support replied" when a support ticket has an unread reply
// It never stores or sends anything except to the user's own subscribed devices.
// It makes its own VAPID keys on first run, so there are no secrets to paste.
// GET  ?key  -> the public VAPID key the app needs to subscribe
// POST       -> run the reminder check (only with the scheduler's secret header)
// POST {"kind":"support"} with a support person's login -> send support-reply notifications now
// POST {"kind":"test"} with anyone's login -> a test notification to that person's own phones
import webpush from "npm:web-push@3.6.7";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H: Record<string, string> = { apikey: KEY, "Content-Type": "application/json" };
if (KEY.startsWith("eyJ")) H.Authorization = "Bearer " + KEY;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info" };

async function db(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

async function config() {
  const rows = await db("momentum_push_config?id=eq.1&select=*");
  let c = rows[0];
  if (!c) throw new Error("Run the Setup SQL first (momentum_push_config is empty).");
  if (!c.vapid_public) {
    const k = webpush.generateVAPIDKeys();
    await db("momentum_push_config?id=eq.1&vapid_public=is.null", { method: "PATCH", body: JSON.stringify({ vapid_public: k.publicKey, vapid_private: k.privateKey }) });
    c = (await db("momentum_push_config?id=eq.1&select=*"))[0];
  }
  return c;
}

// ---------- pure reminder logic (also tested in tools/e2e-push.js) ----------
export function localNow(tz: string, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz || "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(now).map(x => [x.type, x.value]));
  const hour = p.hour === "24" ? "00" : p.hour;
  return { day: `${p.year}-${p.month}-${p.day}`, mins: +hour * 60 + +p.minute, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}
const toMins = (hm: string) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
// deno-lint-ignore no-explicit-any
export function dueReminders(data: any, tz: string, now = new Date(), windowMins = 15) {
  const out: { key: string; title: string; body: string; tag: string }[] = [];
  if (!data || (data.settings && data.settings.reminders === false)) return out;
  const t = localNow(tz, now), log = (data.log || {})[t.day] || {};
  const inWindow = (hm: string) => { const d = t.mins - toMins(hm); return d >= 0 && d < windowMins; };
  (data.meds || []).filter((m: any) => !m.paused).forEach((m: any) => (m.times || []).forEach((time: string) => {
    const key = m.id + "@" + time;
    if (inWindow(time) && !(log.doses || {})[key]) out.push({ key: "dose:" + key, tag: "dose-" + key, title: `${m.name} · ${time}`, body: [m.dose, m.note].filter(Boolean).join(", ") || "Scheduled dose" });
  }));
  if (!log.rest) (data.tasks || []).filter((x: any) => x.time && (x.repeat === "daily" || (x.repeat === "weekdays" && t.wd >= 1 && t.wd <= 5) || (x.repeat === "once" && x.date === t.day))).forEach((x: any) => {
    if (inWindow(x.time) && !(log.tasks || {})[x.id]) out.push({ key: "task:" + x.id, tag: "task-" + x.id, title: x.title, body: x.tiny ? `Too much right now? ${x.tiny}.` : "One small step is enough." });
  });
  const active = (k: string) => { const l = (data.log || {})[k]; return !!(l && (l.rest || l.freeze || Object.values(l.tasks || {}).includes("done") || Object.values(l.doses || {}).includes("taken"))); };
  if (inWindow("20:00") && !active(t.day)) {
    let n = 0; const d = new Date(t.day + "T12:00:00Z");
    for (;;) { d.setUTCDate(d.getUTCDate() - 1); if (!active(d.toISOString().slice(0, 10)) || n > 3650) break; n++; }
    if (n >= 2) out.push({ key: "streak", tag: "streak", title: `Keep your ${n}-day streak 🔥`, body: "One small task or one dose logged is enough for today." });
  }
  return out;
}

// ---------- runner ----------
async function run() {
  const c = await config();
  webpush.setVapidDetails("mailto:support@momentum.invalid", c.vapid_public, c.vapid_private);
  const subs = await db("momentum_push_subs?select=*");
  if (!subs.length) return { subs: 0, sent: 0 };
  const ids = [...new Set(subs.map((s: any) => s.user_id))];
  const users = await db(`momentum_users?select=id,plan,data&id=in.(${ids.join(",")})`);
  const byId = Object.fromEntries(users.map((u: any) => [u.id, u]));
  const news = await db("momentum_announcements?select=*&active=eq.true&push=eq.true&pushed_at=is.null");
  let sent = 0, removed = 0;
  const send = async (s: any, msg: object) => {
    if (s.dead) return;
    try { await webpush.sendNotification(s.sub, JSON.stringify(msg), { TTL: 3600 }); sent++; }
    catch (e: any) {
      if (e.statusCode === 404 || e.statusCode === 410) { s.dead = true; await db(`momentum_push_subs?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: "DELETE" }); removed++; }
      else console.error("push failed", e.statusCode, e.body || e.message);
    }
  };
  for (const uid of ids) {
    const u = byId[uid as string]; if (!u) continue;
    const mine = subs.filter((s: any) => s.user_id === uid), tz = mine[0].tz || "Asia/Kolkata";
    const day = localNow(tz).day;
    const due = dueReminders(u.data, tz);
    if (due.length) {
      const done = await db(`momentum_push_sent?select=key&user_id=eq.${uid}&day=eq.${day}`);
      const have = new Set(done.map((r: any) => r.key));
      for (const r of due.filter(r => !have.has(r.key))) {
        // record first, so a slow run never sends the same reminder twice
        try { await db("momentum_push_sent", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: uid, day, key: r.key }) }); } catch { continue; }
        for (const s of mine) await send(s, { title: r.title, body: r.body, tag: r.tag, url: "./index.html#today" });
      }
    }
    for (const a of news) {
      if (a.audience !== "all" && a.audience !== (u.plan || "basic")) continue;
      for (const s of mine) await send(s, { title: a.title, body: a.body, tag: "news-" + a.id, url: "./index.html#today" });
    }
  }
  for (const a of news) await db(`momentum_announcements?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ pushed_at: new Date().toISOString() }) });
  // tidy: forget sent markers older than 3 days
  const old = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  await db(`momentum_push_sent?day=lt.${old}`, { method: "DELETE" });
  return { subs: subs.length, users: ids.length, sent, removed, announcements: news.length };
}

/** "MOMENTUM support replied": one notification per new reply the person hasn't seen yet.
    Skipped when they turned support alerts off, or already read it in the app. */
// deno-lint-ignore no-explicit-any
export function supportDue(tickets: any[], now = new Date()) {
  const recent = now.getTime() - 3 * 864e5;
  return tickets.filter(t => {
    const upd = new Date(t.updated_at).getTime();
    if (t.last_from !== "admin" || upd < recent) return false;
    if (t.user_pushed_at && new Date(t.user_pushed_at).getTime() >= upd) return false;
    if (t.user_seen_at && new Date(t.user_seen_at).getTime() >= upd) return false;
    return true;
  });
}
async function supportPush() {
  const c = await config();
  webpush.setVapidDetails("mailto:support@momentum.invalid", c.vapid_public, c.vapid_private);
  const due = supportDue(await db("momentum_tickets?select=id,user_id,subject,last_from,updated_at,user_seen_at,user_pushed_at&last_from=eq.admin"));
  let sent = 0;
  for (const t of due) {
    const [u] = await db(`momentum_users?select=data&id=eq.${t.user_id}`);
    const off = u && u.data && u.data.settings && u.data.settings.supportPush === false;
    const subs = off ? [] : await db(`momentum_push_subs?select=*&user_id=eq.${t.user_id}`);
    const [m] = await db(`momentum_ticket_msgs?select=body&ticket_id=eq.${t.id}&from_admin=is.true&order=at.desc&limit=1`);
    const text = ((m && m.body) || "You have a new reply.").replace(/\s+/g, " ");
    const body = text.length > 110 ? text.slice(0, 108) + "…" : text;
    for (const s of subs) {
      try { await webpush.sendNotification(s.sub, JSON.stringify({ title: "💬 MOMENTUM support replied", body, tag: "support-" + t.id, url: "./index.html#chat=" + t.id }), { TTL: 86400 }); sent++; }
      catch (e: any) { if (e.statusCode === 404 || e.statusCode === 410) await db(`momentum_push_subs?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: "DELETE" }); }
    }
    // remember it, so the next run doesn't send the same reply again
    await db(`momentum_tickets?id=eq.${t.id}`, { method: "PATCH", body: JSON.stringify({ user_pushed_at: new Date().toISOString() }) });
  }
  return sent;
}
/** Who is calling? (their own login, checked with Supabase Auth). null if not signed in. */
async function callerId(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/.test(auth) || auth.includes(KEY)) return null;
  const r = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: KEY, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? String(u.id) : null;
}
/** "Send a test notification" from the app's Settings: to the caller's own phones only. */
async function testPush(uid: string) {
  const c = await config();
  webpush.setVapidDetails("mailto:support@momentum.invalid", c.vapid_public, c.vapid_private);
  const subs = await db(`momentum_push_subs?select=*&user_id=eq.${uid}`);
  let sent = 0;
  for (const s of subs) {
    try { await webpush.sendNotification(s.sub, JSON.stringify({ title: "🔔 MOMENTUM test", body: "Notifications work on this phone. You'll hear from us here.", tag: "test", url: "./index.html#settings" }), { TTL: 600 }); sent++; }
    catch (e: any) { if (e.statusCode === 404 || e.statusCode === 410) await db(`momentum_push_subs?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: "DELETE" }); }
  }
  return { phones: subs.length, sent };
}
/** Is the caller signed in as MOMENTUM support staff? (their own login, checked by the database) */
async function isStaff(req: Request) {
  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/.test(auth) || auth.includes(KEY)) return false;
  const r = await fetch(`${URL_}/rest/v1/rpc/is_momentum_staff`, { method: "POST", headers: { apikey: KEY, Authorization: auth, "Content-Type": "application/json" }, body: "{}" });
  return r.ok && (await r.json()) === true;
}

/** Proof photos are kept for 30 days, then deleted (checked once an hour). */
async function cleanupProofs() {
  if (new Date().getUTCMinutes() >= 5) return 0;
  const before = new Date(Date.now() - 30 * 864e5).toISOString();
  const rows = await db(`momentum_points?select=id,proof&proof=not.is.null&at=lt.${before}&limit=500`);
  if (!rows.length) return 0;
  const r = await fetch(`${URL_}/storage/v1/object/momentum-proof`, { method: "DELETE", headers: H, body: JSON.stringify({ prefixes: rows.map((x: any) => x.proof) }) });
  if (!r.ok) throw new Error(`photo cleanup: ${r.status} ${await r.text()}`);
  await db(`momentum_points?id=in.(${rows.map((x: any) => x.id).join(",")})`, { method: "PATCH", body: JSON.stringify({ proof: null }) });
  return rows.length;
}

if (!Deno.env.get("MOMENTUM_NO_SERVE")) Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.method === "GET") {
      const c = await config();
      return Response.json({ publicKey: c.vapid_public }, { headers: CORS });
    }
    const c = await config();
    let kind = ""; try { kind = ((await req.clone().json()) || {}).kind || ""; } catch { kind = ""; }
    if (kind === "test") {
      const uid = await callerId(req);
      if (!uid) return new Response("forbidden", { status: 403, headers: CORS });
      return Response.json(await testPush(uid), { headers: CORS });
    }
    if (kind === "support" && req.headers.get("x-cron") !== c.cron_secret) {
      // the admin console asks for this right after a reply, so the person hears about it straight away
      if (!(await isStaff(req))) return new Response("forbidden", { status: 403, headers: CORS });
      return Response.json({ supportSent: await supportPush() }, { headers: CORS });
    }
    if (req.headers.get("x-cron") !== c.cron_secret) return new Response("forbidden", { status: 403, headers: CORS });
    const out: Record<string, unknown> = await run();
    try { out.supportSent = await supportPush(); } catch (e) { out.supportError = String((e as Error).message || e); }
    try { out.photosDeleted = await cleanupProofs(); } catch (e) { out.photoCleanup = String((e as Error).message || e); }
    return Response.json(out, { headers: CORS });
  } catch (e) {
    console.error(e);
    return Response.json({ error: String((e as Error).message || e) }, { status: 500, headers: CORS });
  }
});
