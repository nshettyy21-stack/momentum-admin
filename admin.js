/* MOMENTUM admin console.
   Reads every user's row in momentum_users (summary columns + the full app data in `data`).
   Edits write the whole `data` back with admin_rev + 1; the user's app adopts it the next time it opens
   or comes to the foreground. Every edit is written to momentum_admin_log (see Setup for the SQL). */
(function () {
  'use strict';
  const SB_URL = 'https://jjekohxdlpojvkmxbzcn.supabase.co', SB_KEY = 'sb_publishable_t8LA6oC_XRIGLFz8Wcvq_g_MIrzYfKA';
  const sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, storageKey: 'momentum.admin.auth' } });
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const today = () => dayKey(new Date());
  const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return dayKey(d); };
  const fmtDate = s => s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const fmtTime = s => s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const inr = pts => '₹' + (Math.round((pts || 0) / 10 * 100) / 100).toLocaleString('en-IN');
  const ago = s => {
    if (!s) return '—';
    const m = Math.round((Date.now() - new Date(s)) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return m + 'm ago';
    const h = Math.round(m / 60); if (h < 24) return h + 'h ago';
    const d = Math.round(h / 24); return d < 30 ? d + 'd ago' : fmtDate(s);
  };
  const SIZE = { s: 'Small', m: 'Medium', l: 'Big' };

  let me = null, myRole = null, team = null, teamErr = '', appSettings = null, users = [], allUsers = [], pushSubs = null, audit = [], notes = {}, news = null, filterTag = '', timer = null, sortK = 'last_seen', sortDir = -1, filterPlan = 'all', query = '';
  let route = ['overview'], uTab = 'overview';
  const D = u => u.data || {};
  function activeDay(d, k) { const l = (d.log || {})[k]; return !!(l && (l.rest || l.freeze || Object.values(l.tasks || {}).includes('done') || Object.values(l.doses || {}).includes('taken'))); }
  function streakOf(d) { let i = activeDay(d, today()) ? 0 : 1, n = 0; while (n < 3660 && activeDay(d, daysAgo(i))) { n++; i++; } return n; }
  const nameOf = u => u.name || (D(u).avatar || {}).name || (u.email || '').split('@')[0] || '—';

  /* ---------------- auth ---------------- */
  async function boot() {
    const { data } = await sb.auth.getSession();
    if (data.session) await enter(data.session.user); else showLogin();
  }
  function showLogin(msg) {
    $('app').hidden = true; $('login').hidden = false;
    if (msg) { $('l-err').textContent = msg; $('l-err').hidden = false; }
  }
  async function enter(user) {
    let role = null;
    const r = await sb.rpc('momentum_my_role');
    if (!r.error) role = r.data || null;
    else { const { data: ok, error } = await sb.rpc('is_momentum_admin'); role = !error && ok ? 'admin' : null; }
    if (!role) { await sb.auth.signOut(); showLogin('This account does not have admin access.'); return; }
    me = user; myRole = role;
    document.body.classList.toggle('role-support', role === 'support');
    $('login').hidden = true; $('app').hidden = false;
    $('who').textContent = user.email + (role === 'support' ? ' · support' : '');
    log(`session started as ${user.email} (${role === 'support' ? 'support agent' : 'admin'})`, 'dim');
    sb.from('momentum_admin_log').insert({ admin_email: user.email, user_id: null, user_email: null, action: 'admin.login', detail: { role } }).then(() => {}, () => {});
    if (role === 'support' && !/^#\/support/.test(location.hash)) location.hash = '#/support';
    await load();
    clearInterval(timer); timer = setInterval(() => load(true), 30000);
    if (window.MomentumSupport) MomentumSupport.mount({ sb, esc, ago, fmtTime, toast, log, me: () => me, userById: id => allUsers.find(u => u.id === id) });
    go();
  }
  let setup = false;
  $('l-switch').addEventListener('click', e => {
    e.preventDefault(); setup = !setup; $('l-err').hidden = true;
    $('l-btn').textContent = setup ? 'Create admin login' : 'Log in';
    $('l-pass').setAttribute('autocomplete', setup ? 'new-password' : 'current-password');
    $('l-switch-wrap').textContent = setup ? 'Your email must be on the admin list in Supabase.' : '';
  });
  $('login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const email = $('l-email').value.trim(), password = $('l-pass').value;
    if (setup && password.length < 8) { showLogin('Use at least 8 characters for your admin password.'); return; }
    const btn = $('l-btn'), label = btn.textContent; $('l-err').hidden = true; btn.disabled = true; btn.textContent = 'Please wait…';
    const { data, error } = setup ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
    btn.disabled = false; btn.textContent = label;
    if (error) { showLogin(/already registered/i.test(error.message) ? 'This email already has a login. Use Log in instead.' : /invalid/i.test(error.message) ? 'That email and password do not match.' : error.message); return; }
    if (!data.session) { showLogin('Check your inbox to confirm the email, then log in.'); return; }
    await enter(data.user);
  });
  $('logout').addEventListener('click', async () => { clearInterval(timer); await sb.auth.signOut(); location.hash = ''; location.reload(); });
  $('refresh').addEventListener('click', () => load());

  /* ---------------- data ---------------- */
  const TU = window.MomentumTestUsers || { isTest: () => false, make: () => [], count: 0 };
  let showTest = true; try { showTest = localStorage.getItem('momentum.admin.showTest') !== '0'; } catch (e) { /* ignore */ }
  let hasRev = true; const setupErr = { log: '', news: '' };
  async function load(quiet) {
    if (myRole === 'support') { if (!quiet) render(); return; }
    let res = await sb.from('momentum_users').select('*').order('last_seen', { ascending: false });
    if (res.error) { log('load failed: ' + res.error.message, 'err'); return; }
    allUsers = res.data || [];
    hasRev = allUsers.length === 0 || 'admin_rev' in allUsers[0];
    allUsers.forEach(u => { u.isTest = TU.isTest(u); });
    users = showTest ? allUsers : allUsers.filter(u => !u.isTest);
    const a = await sb.from('momentum_admin_log').select('*').order('at', { ascending: false }).limit(500);
    audit = a.error ? null : (a.data || []); setupErr.log = a.error ? a.error.message : '';
    const n = await sb.from('momentum_admin_notes').select('*');
    notes = {}; (n.error ? [] : n.data || []).forEach(r => { notes[r.user_id] = r; });
    const an = await sb.from('momentum_announcements').select('*').order('at', { ascending: false });
    news = an.error ? null : (an.data || []);
    const st = await sb.from('momentum_settings').select('*').eq('id', 1).maybeSingle();
    appSettings = st.error ? null : (st.data || {}); setupErr.news = an.error ? an.error.message : '';
    if (!quiet && (a.error || an.error)) log('setup check: ' + [setupErr.log, setupErr.news].filter(Boolean).join(' | '), 'err');
    allUsers.forEach(u => { u.streak = streakOf(D(u)); u.tags = (notes[u.id] || {}).tags || []; });
    const tm = await sb.from('momentum_admins').select('*').order('added_at', { ascending: true });
    team = tm.error ? null : (tm.data || []); teamErr = tm.error ? tm.error.message : '';
    const ps = await sb.from('momentum_push_subs').select('user_id');
    pushSubs = ps.error ? null : (ps.data || []);
    $('n-users').textContent = users.length;
    if (!quiet) log(`loaded ${users.length} users${audit ? ', ' + audit.length + ' admin log entries' : ''}`, 'dim');
    if (!(quiet && document.querySelector('.modal-bg, .main textarea:focus, .main input:focus'))) render();
  }
  const findUser = id => users.find(u => u.id === id);
  function matchUsers(q) {
    q = String(q || '').toLowerCase().trim();
    if (!q) return [];
    const exact = users.filter(u => (u.email || '').toLowerCase() === q || u.id === q);
    if (exact.length) return exact;
    return users.filter(u => (u.email || '').toLowerCase().includes(q) || nameOf(u).toLowerCase().includes(q));
  }

  /** Apply a change to a user's app data and save it, with an admin log entry. */
  async function saveUser(u, mutate, action, detail) {
    if (!hasRev) { toast('Run the setup SQL first (Setup page) to enable editing.', true); location.hash = '#/setup'; return false; }
    const data = JSON.parse(JSON.stringify(D(u)));
    mutate(data);
    const rev = (u.admin_rev | 0) + 1;
    data.adminRev = rev;
    const dk = today(), dl = (data.log || {})[dk] || {};
    const patch = {
      data, admin_rev: rev, plan: (data.plan || {}).id || 'basic', points: data.points | 0, lifetime: data.lifetime | 0,
      name: (data.avatar || {}).name || u.name || '', tasks_count: (data.tasks || []).length, meds_count: (data.meds || []).length,
      done_today: Object.values(dl.tasks || {}).filter(v => v === 'done').length, doses_today: Object.values(dl.doses || {}).filter(v => v === 'taken').length,
      avatar: data.avatar || {}, updated_at: new Date().toISOString()
    };
    const { error } = await sb.from('momentum_users').update(patch).eq('id', u.id);
    if (error) { log(`${action} failed for ${u.email}: ${error.message}`, 'err'); toast('Could not save: ' + error.message, true); return false; }
    Object.assign(u, patch);
    const entry = { admin_email: me.email, user_id: u.id, user_email: u.email, action, detail: detail || {} };
    const al = await sb.from('momentum_admin_log').insert(entry);
    if (al.error) log('admin log not written: ' + al.error.message, 'err'); else if (audit) audit.unshift(Object.assign({ at: new Date().toISOString() }, entry));
    log(`${action} · ${u.email} · ${JSON.stringify(detail || {})}`, 'ok');
    toast('Saved. The user\'s app updates next time it opens.');
    render();
    return true;
  }

  /* ---------------- terminal ---------------- */
  function log(text, kind) {
    const out = $('term-out'), line = document.createElement('div');
    line.className = 'l-' + (kind || 'ok');
    line.textContent = (kind === 'cmd' ? '> ' : '') + text;
    out.appendChild(line); out.scrollTop = out.scrollHeight;
  }
  $('term-toggle').addEventListener('click', () => $('term').classList.toggle('closed'));
  const HELP = [
    'help                         show this list',
    'users [text]                 list users (optionally matching text)',
    'open <email|name>            open a user',
    'points <email> <+n|-n> [why] add or remove points',
    'plan <email> basic|plus      change a user\'s plan',
    'activity | rewards | audit   open those pages',
    'stats                        totals in the terminal',
    'tag <email> <tag>            add a tag (untag <email> <tag> removes it)',
    'announce <message>           send a banner to everyone\'s app',
    'insights | news | support | settings   open those pages',
    'season christmas | season off   turn the Christmas event on or off',
    'tickets                     list open support tickets',
    'team                        admins, support agents and what each has done',
    'refresh                      reload data',
    'clear                        clear the terminal'
  ];
  const hist = []; let hi = 0;
  $('cmd').addEventListener('keydown', e => {
    if (e.key === 'ArrowUp' && hist.length) { hi = Math.max(0, hi - 1); e.target.value = hist[hi]; e.preventDefault(); }
    if (e.key === 'ArrowDown' && hist.length) { hi = Math.min(hist.length, hi + 1); e.target.value = hist[hi] || ''; e.preventDefault(); }
  });
  document.addEventListener('keydown', e => {
    if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('cmd').focus(); $('cmd').select(); return; }
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('cmd').focus(); }
  });
  $('cmd-form').addEventListener('submit', e => { e.preventDefault(); const v = $('cmd').value.trim(); if (!v) return; hist.push(v); hi = hist.length; $('cmd').value = ''; run(v); });

  function one(q) {
    const m = matchUsers(q);
    if (!m.length) { log('no user matches "' + q + '"', 'err'); return null; }
    if (m.length > 1) { log(m.length + ' users match "' + q + '": ' + m.slice(0, 8).map(u => u.email).join(', '), 'err'); return null; }
    return m[0];
  }
  async function run(line) {
    log(line, 'cmd');
    $('term').classList.remove('closed');
    const [cmd, ...args] = line.split(/\s+/);
    if (myRole === 'support' && !['help', '?', 'clear', 'support', 'tickets'].includes((cmd || '').toLowerCase())) { log('Support agents can use: support, tickets, clear. Everything else is for admins.', 'err'); return; }
    switch ((cmd || '').toLowerCase()) {
      case 'tickets': { const ts = (window.MomentumSupport && MomentumSupport.tickets) || []; const open = ts.filter(t => t.status !== 'closed'); log(`${open.length} open ticket(s), ${ts.filter(t => MomentumSupport.unread(t)).length} need a reply`, 'ok'); open.slice(0, 15).forEach(t => log(`#${t.id}  ${t.email}  ${t.subject}`, 'dim')); break; }
      case 'team': location.hash = '#/team'; break;
      case 'help': case '?': HELP.forEach(h => log(h, 'dim')); break;
      case 'clear': $('term-out').innerHTML = ''; break;
      case 'refresh': await load(); break;
      case 'users': {
        const list = args.length ? matchUsers(args.join(' ')) : users;
        list.slice(0, 30).forEach(u => log(`${(u.email || '').padEnd(32)} ${nameOf(u).padEnd(16)} ${(u.plan || 'basic').padEnd(6)} ${String(u.points | 0).padStart(7)} pts  seen ${ago(u.last_seen)}`));
        log(list.length + ' user(s)', 'dim');
        query = args.join(' '); location.hash = '#/users'; break;
      }
      case 'open': { const u = one(args.join(' ')); if (u) { location.hash = '#/user/' + u.id; log('opened ' + u.email, 'dim'); } break; }
      case 'points': {
        const n = parseInt(args[1], 10), u = args[0] && one(args[0]);
        if (!u) break;
        if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 100000) { log('usage: points <email> <+n|-n> [reason]', 'err'); break; }
        await adjustPoints(u, n, args.slice(2).join(' ') || 'Adjusted by MOMENTUM support'); break;
      }
      case 'plan': {
        const u = args[0] && one(args[0]), p = (args[1] || '').toLowerCase();
        if (!u) break;
        if (!['basic', 'plus'].includes(p)) { log('usage: plan <email> basic|plus', 'err'); break; }
        await setPlan(u, p); break;
      }
      case 'activity': case 'rewards': case 'audit': case 'setup': case 'overview': location.hash = '#/' + cmd.toLowerCase(); break;
      case 'tag': case 'untag': {
        const u = args[0] && one(args[0]), tag = (args[1] || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
        if (!u) break;
        if (!tag) { log('usage: ' + cmd + ' <email> <tag>', 'err'); break; }
        const cur = (notes[u.id] || {}).tags || [];
        await saveNote(u, { tags: cmd === 'tag' ? [...new Set(cur.concat(tag))] : cur.filter(t => t !== tag) }); break;
      }
      case 'announce': {
        const body = args.join(' ').trim();
        if (!body) { log('usage: announce <message>', 'err'); break; }
        await sendNews({ title: 'News from MOMENTUM', body, audience: 'all' }); break;
      }
      case 'insights': case 'news': case 'support': case 'settings': location.hash = '#/' + cmd.toLowerCase(); break;
      case 'season': {
        const v = (args[0] || '').toLowerCase();
        if (!['christmas', 'off'].includes(v)) { log('usage: season christmas | season off', 'err'); break; }
        await saveSeason({ season: v === 'off' ? null : 'christmas' }); break;
      }
      case 'stats': { const t = totals(); Object.entries(t).forEach(([k, v]) => log(k.padEnd(22) + v)); break; }
      default: log('unknown command: ' + cmd + '  (type help)', 'err');
    }
  }

  /* ---------------- actions ---------------- */
  function adjustPoints(u, n, reason) {
    return saveUser(u, d => {
      d.points = Math.max(0, (d.points | 0) + n);
      d.history = d.history || [];
      d.history.unshift({ day: today(), at: Date.now(), label: reason, pts: n, kind: 'admin' });
      d.history = d.history.slice(0, 200);
    }, 'points', { change: n, reason });
  }
  function setPlan(u, p) {
    return saveUser(u, d => { d.plan = Object.assign({}, d.plan || {}, { id: p, since: today() }); }, 'plan', { from: (D(u).plan || {}).id || 'basic', to: p });
  }

  async function saveNote(u, patch) {
    const row = Object.assign({ user_id: u.id, tags: [], note: '' }, notes[u.id] || {}, patch, { updated_at: new Date().toISOString(), updated_by: me.email });
    delete row.id;
    const { error } = await sb.from('momentum_admin_notes').upsert(row, { onConflict: 'user_id' });
    if (error) { log('note not saved: ' + error.message, 'err'); toast('Could not save. Run the Setup SQL first.', true); return false; }
    notes[u.id] = row; u.tags = row.tags;
    log(`note · ${u.email} · tags: ${row.tags.join(', ') || '—'}`, 'ok'); toast('Saved.'); render();
    return true;
  }
  async function sendNews(a) {
    const row = Object.assign({ active: true, by: me.email }, a);
    const { error } = await sb.from('momentum_announcements').insert(row);
    if (error) { log('announcement not sent: ' + error.message, 'err'); toast('Could not send. Run the Setup SQL first.', true); return false; }
    await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: null, user_email: '(everyone)', action: 'announce', detail: { title: a.title, audience: a.audience } });
    log('announcement sent to ' + a.audience + ': ' + a.body, 'ok'); toast('Announcement is live. Users see it next time they open the app.');
    await load(true); return true;
  }

  /* ---------------- modal + toast ---------------- */
  function modal(title, bodyHtml, onOk, okLabel) {
    const bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = `<form class="modal" novalidate><h3></h3>${bodyHtml}<p class="err" hidden></p><div class="row"><button class="btn" type="button" data-x>Cancel</button><button class="btn btn-primary" type="submit">${esc(okLabel || 'Save')}</button></div></form>`;
    bg.querySelector('h3').textContent = title;
    const close = () => bg.remove();
    bg.addEventListener('click', e => { if (e.target === bg || e.target.hasAttribute('data-x')) close(); });
    bg.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    bg.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target, err = f.querySelector('.err');
      const v = name => (f.elements[name] ? f.elements[name].value : '');
      try { const msg = await onOk(v, f); if (typeof msg === 'string') { err.textContent = msg; err.hidden = false; return; } close(); }
      catch (x) { err.textContent = x.message; err.hidden = false; }
    });
    document.body.appendChild(bg);
    const first = bg.querySelector('input, select, textarea'); if (first) first.focus();
  }
  let toastT = null;
  function toast(text, bad) {
    let t = document.querySelector('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = text; t.classList.toggle('bad', !!bad); clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 3500);
  }

  /* ---------------- routing ---------------- */
  function go() {
    route = (location.hash.replace(/^#\/?/, '') || 'overview').split('/');
    document.querySelectorAll('.nav').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') === '#/' + route[0] || (route[0] === 'user' && a.getAttribute('href') === '#/users') ? 'page' : 'false'));
    render();
    $('main').scrollTop = 0;
  }
  window.addEventListener('hashchange', go);
  function render() {
    if (!me) return;
    if (myRole === 'support' && route[0] !== 'support') { location.hash = '#/support'; return; }
    const v = { team: teamPage, overview, insights, support: () => window.MomentumSupport && MomentumSupport.page(route), settings: settingsPage, news: newsPage, users: usersPage, user: userPage, activity, rewards, medicines, audit: auditPage, setup: setupPage }[route[0]] || overview;
    v();
  }

  /* ---------------- pages ---------------- */
  function totals() {
    const day = today(), mk = day.slice(0, 7);
    let claims = 0, doses = 0, done = 0;
    users.forEach(u => {
      (D(u).redemptions || []).forEach(r => { if ((r.month || '') === mk) claims += r.value || 0; });
      const dl = (D(u).log || {})[day] || {};
      doses += Object.values(dl.doses || {}).filter(x => x === 'taken').length;
      done += Object.values(dl.tasks || {}).filter(x => x === 'done').length;
    });
    return {
      'Users': users.length,
      'Active today': users.filter(u => u.last_seen && new Date(u.last_seen).toDateString() === new Date().toDateString()).length,
      'Plus members': users.filter(u => u.plan === 'plus').length,
      'Points outstanding': users.reduce((a, u) => a + (u.points | 0), 0),
      'Claimed this month': '₹' + claims.toLocaleString('en-IN'),
      'Tasks done today': done,
      'Doses taken today': doses
    };
  }
  function overview() {
    const t = totals();
    const days = Array.from({ length: 14 }, (_, i) => daysAgo(13 - i));
    const joins = days.map(k => users.filter(u => u.created_at && dayKey(new Date(u.created_at)) === k).length);
    const active = days.map(k => users.filter(u => (D(u).log || {})[k] && Object.values(D(u).log[k].tasks || {}).concat(Object.values(D(u).log[k].doses || {})).some(x => x === 'done' || x === 'taken')).length);
    const max = Math.max(1, ...joins, ...active), W = 700, H = 140, bw = W / 14;
    const bars = days.map((k, i) => {
      const ha = active[i] / max * (H - 20), hj = joins[i] / max * (H - 20);
      return `<rect x="${i * bw + 6}" y="${H - ha}" width="${bw / 2 - 6}" height="${ha}" rx="3" fill="#5C7D2A"><title>${k}: ${active[i]} active</title></rect><rect x="${i * bw + bw / 2}" y="${H - hj}" width="${bw / 2 - 6}" height="${hj}" rx="3" fill="#B6EE55"><title>${k}: ${joins[i]} new</title></rect>`;
    }).join('');
    const recent = feed().slice(0, 12);
    $('main').innerHTML = `<div class="crumbs">~/overview</div><h1>Overview</h1><p class="muted">Live data from the MOMENTUM app. Refreshes every 30 seconds.</p>
      <div class="stats">${Object.entries(t).map(([k, v]) => `<div class="stat"><b>${esc(typeof v === 'number' ? v.toLocaleString('en-IN') : v)}</b><span>${esc(k)}</span></div>`).join('')}</div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
        <section class="card"><div class="card-head"><h2>Last 14 days</h2><span class="small"><span class="pill" style="color:#B6EE55">■ new users</span> <span class="pill" style="color:#7FA640">■ active users</span></span></div>
          <svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="New and active users per day for the last 14 days">${bars}</svg></section>
        <section class="card"><div class="card-head"><h2>Latest activity</h2><a href="#/activity" class="small">All activity →</a></div>${feedTable(recent, true)}</section>
      </div>`;
  }

  function usersPage() {
    const q = query.toLowerCase();
    let list = users.filter(u => (filterPlan === 'all' || (u.plan || 'basic') === filterPlan) && (!filterTag || (u.tags || []).includes(filterTag)) && (!q || (u.email || '').toLowerCase().includes(q) || nameOf(u).toLowerCase().includes(q)));
    list = list.slice().sort((a, b) => { const x = a[sortK], y = b[sortK]; return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
    const col = (k, l) => `<th data-sort="${k}" aria-sort="${sortK === k ? (sortDir > 0 ? 'ascending' : 'descending') : 'none'}">${l}${sortK === k ? (sortDir > 0 ? ' ↑' : ' ↓') : ''}</th>`;
    $('main').innerHTML = `<div class="crumbs">~/users</div><h1>Users</h1>
      <section class="card" style="margin-top:12px"><div class="card-head"><h2>${list.length} of ${users.length}</h2>
        <div class="toolbar"><input type="search" id="uq" placeholder="Search name or email" value="${esc(query)}" aria-label="Search users">
        <select id="uplan" aria-label="Plan"><option value="all">All plans</option><option value="basic">Basic</option><option value="plus">Plus</option></select>
        <select id="utag" aria-label="Tag"><option value="">All tags</option>${[...new Set(users.flatMap(u => u.tags || []))].sort().map(t => `<option value="${esc(t)}">#${esc(t)}</option>`).join('')}</select>
        <button class="btn" id="csv" type="button">Export CSV</button></div></div>
        <div class="table-wrap"><table><thead><tr>${col('name', 'Name')}${col('email', 'Email')}${col('plan', 'Plan')}${col('points', 'Points')}${col('lifetime', 'Lifetime')}${col('tasks_count', 'Tasks')}${col('meds_count', 'Meds')}${col('streak', 'Streak')}${col('done_today', 'Done today')}${col('last_seen', 'Last seen')}${col('created_at', 'Joined')}</tr></thead>
        <tbody>${list.map(u => `<tr class="click" data-id="${esc(u.id)}" tabindex="0"><td><b>${esc(nameOf(u))}</b>${u.isTest ? ' <span class="pill test">test</span>' : ''}${(u.tags || []).map(t => ` <span class="pill tag">#${esc(t)}</span>`).join('')}</td><td class="mono small">${esc(u.email)}</td><td><span class="pill ${u.plan === 'plus' ? 'plus' : ''}">${esc(u.plan || 'basic')}</span></td><td class="num">${(u.points | 0).toLocaleString('en-IN')}</td><td class="num dim">${(u.lifetime | 0).toLocaleString('en-IN')}</td><td class="num">${u.tasks_count | 0}</td><td class="num">${u.meds_count | 0}</td><td class="num">${u.streak ? '🔥' + u.streak : '—'}</td><td class="num">${u.done_today | 0} · ${u.doses_today | 0}💊</td><td class="small">${ago(u.last_seen)}</td><td class="small dim">${fmtDate(u.created_at)}</td></tr>`).join('') || `<tr><td colspan="11" class="empty">No users${q ? ' match "' + esc(query) + '"' : ' yet'}.</td></tr>`}</tbody></table></div></section>`;
    $('uplan').value = filterPlan; $('utag').value = filterTag;
    $('utag').addEventListener('change', e => { filterTag = e.target.value; usersPage(); });
    $('uq').addEventListener('input', e => { query = e.target.value; const pos = e.target.selectionStart; usersPage(); const i = $('uq'); i.focus(); i.setSelectionRange(pos, pos); });
    $('uplan').addEventListener('change', e => { filterPlan = e.target.value; usersPage(); });
    document.querySelectorAll('th[data-sort]').forEach(th => th.addEventListener('click', () => { const k = th.dataset.sort; if (sortK === k) sortDir *= -1; else { sortK = k; sortDir = -1; } usersPage(); }));
    document.querySelectorAll('tr.click').forEach(tr => { const open = () => { location.hash = '#/user/' + tr.dataset.id; }; tr.addEventListener('click', open); tr.addEventListener('keydown', e => { if (e.key === 'Enter') open(); }); });
    $('csv').addEventListener('click', () => {
      const cols = ['id', 'email', 'name', 'plan', 'points', 'lifetime', 'tasks_count', 'meds_count', 'done_today', 'doses_today', 'created_at', 'last_seen'];
      const q2 = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const csv = [cols.join(',')].concat(list.map(u => cols.map(c => q2(c === 'name' ? nameOf(u) : u[c])).join(','))).join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'momentum-users-' + today() + '.csv'; a.click();
      log('exported ' + list.length + ' users to CSV', 'dim');
    });
  }

  /* ---- one user ---- */
  const U_TABS = [['overview', 'Overview'], ['timeline', 'Timeline'], ['notes', 'Notes & tags'], ['support', 'Support'], ['points', 'Points history'], ['tasks', 'Tasks'], ['meds', 'Medicines'], ['log', 'Daily log'], ['rewards', 'Rewards'], ['wardrobe', 'Wardrobe'], ['settings', 'Settings & caregiver'], ['admin', 'Admin changes'], ['raw', 'Raw data']];
  function userPage() {
    const u = findUser(route[1]);
    if (!u) { $('main').innerHTML = `<div class="crumbs"><a href="#/users">~/users</a>/?</div><p class="empty">User not found. They may have deleted their account.</p>`; return; }
    if (route[2]) uTab = route[2];
    const d = D(u), plan = (d.plan || {}).id || u.plan || 'basic';
    $('main').innerHTML = `<div class="crumbs"><a href="#/users">~/users</a>/${esc(u.email)}</div>
      <div class="u-head"><div class="ini">${esc(nameOf(u).charAt(0).toUpperCase())}</div>
        <div><h1>${esc(nameOf(u))} <span class="pill ${plan === 'plus' ? 'plus' : ''}">${esc(plan)}</span>${u.isTest ? ' <span class="pill test">test user</span>' : ''}</h1><div class="tags-row">${(u.tags || []).map(t => `<span class="pill tag">#${esc(t)}</span>`).join(' ')}${u.streak ? ` <span class="pill">🔥 ${u.streak}-day streak</span>` : ''}</div><div class="mono small muted">${esc(u.email)} · id ${esc(u.id.slice(0, 8))}… · joined ${fmtDate(u.created_at)} · seen ${ago(u.last_seen)}</div></div>
        <div class="acts"><button class="btn" data-act="points" type="button">± Points</button><button class="btn" data-act="plan" type="button">Change plan</button><button class="btn" data-act="profile" type="button">Edit profile</button><button class="btn btn-danger" data-act="delete" type="button">Delete data</button></div></div>
      <div class="kv"><div><span>Points</span><b>${(d.points | 0).toLocaleString('en-IN')}</b><span>${inr(d.points)}</span></div><div><span>Lifetime</span><b>${(d.lifetime | 0).toLocaleString('en-IN')}</b></div><div><span>Tasks</span><b>${(d.tasks || []).length}</b></div><div><span>Medicines</span><b>${(d.meds || []).length}</b></div><div><span>Adherence 7d</span><b>${adherence(d, 7)}</b></div><div><span>Active days 30d</span><b>${activeDays(d, 30)}</b></div></div>
      <div class="tabs" role="tablist">${U_TABS.map(([k, l]) => `<button class="tab" role="tab" type="button" data-tab="${k}" aria-selected="${uTab === k}">${l}</button>`).join('')}</div>
      <div id="u-body"></div>`;
    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => { uTab = b.dataset.tab; history.replaceState(null, '', '#/user/' + u.id + '/' + uTab); userPage(); }));
    document.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => userAction(u, b.dataset.act)));
    ({ overview: uOverview, timeline: uTimeline, notes: uNotes, support: uSupport, points: uPoints, tasks: uTasks, meds: uMeds, log: uLog, rewards: uRewards, wardrobe: uWardrobe, settings: uSettings, admin: uAdmin, raw: uRaw }[uTab] || uOverview)(u, $('u-body'));
  }
  function adherence(d, n) {
    let t = 0, ok = 0;
    for (let i = 0; i < n; i++) { const dl = (d.log || {})[daysAgo(i)]; if (!dl) continue; Object.values(dl.doses || {}).forEach(v => { t++; if (v === 'taken') ok++; }); }
    return t ? Math.round(ok / t * 100) + '%' : '—';
  }
  function activeDays(d, n) { let c = 0; for (let i = 0; i < n; i++) { const dl = (d.log || {})[daysAgo(i)]; if (dl && (Object.values(dl.tasks || {}).includes('done') || Object.values(dl.doses || {}).includes('taken'))) c++; } return c; }

  function userAction(u, act) {
    const d = D(u);
    if (act === 'points') return modal('Add or remove points', `<label>Change (use - to remove)<input name="n" type="number" step="1" placeholder="e.g. 100 or -50" required></label><label>Reason (the user sees this in their history)<input name="why" maxlength="80" value="Bonus from MOMENTUM support"></label><p class="muted small">Current balance: ${(d.points | 0).toLocaleString('en-IN')} points. 10 points = ₹1.</p>`,
      async v => { const n = parseInt(v('n'), 10); if (!Number.isFinite(n) || n === 0) return 'Enter a number other than 0.'; if (Math.abs(n) > 100000) return 'That is too large.'; await adjustPoints(u, n, v('why').trim() || 'Adjusted by MOMENTUM support'); });
    if (act === 'plan') return modal('Change plan', `<label>Plan<select name="p"><option value="basic">Basic · ₹299</option><option value="plus">Plus · ₹399</option></select></label><p class="muted small">This only changes the plan in the app. It doesn't charge or refund anyone.</p>`,
      async v => { await setPlan(u, v('p')); });
    if (act === 'profile') return modal('Edit profile', `<label>Name<input name="name" maxlength="24" value="${esc((d.avatar || {}).name || u.name || '')}"></label><label>Caregiver name<input name="cg" maxlength="40" value="${esc((d.caregiver || {}).name || '')}"></label><label>Caregiver phone<input name="cgp" maxlength="20" value="${esc((d.caregiver || {}).phone || '')}"></label>`,
      async v => { await saveUser(u, x => { x.avatar = Object.assign({}, x.avatar, { name: v('name').trim() }); x.caregiver = Object.assign({}, x.caregiver, { name: v('cg').trim(), phone: v('cgp').trim() }); }, 'profile', { name: v('name').trim() }); });
    if (act === 'delete') return modal('Delete this user\'s data?', `<p class="muted">This deletes <b>${esc(u.email)}</b>'s tasks, medicines, points and history from the server. Their login stays; the app starts fresh for them. Type <b class="mono">delete</b> to confirm.</p><label>Confirm<input name="c" autocomplete="off"></label>`,
      async v => {
        if (v('c') !== 'delete') return 'Type delete to confirm.';
        const { error } = await sb.from('momentum_users').delete().eq('id', u.id);
        if (error) return error.message;
        await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: u.id, user_email: u.email, action: 'delete', detail: {} });
        log('deleted data for ' + u.email, 'ok'); users = users.filter(x => x !== u); location.hash = '#/users';
      }, 'Delete');
  }

  function uSupport(u, el) {
    const list = window.MomentumSupport ? MomentumSupport.forUser(u.id) : [];
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Support tickets (${list.length})</h2></div>${list.length ? `<div class="table-wrap"><table><tbody>${list.map(t => `<tr class="click" data-t="${t.id}"><td><b>${esc(t.subject)}</b></td><td><span class="pill ${t.status === 'closed' ? 'ok' : ''}">${t.status === 'closed' ? 'solved' : 'open'}</span></td><td class="small">${ago(t.updated_at)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No tickets from this person.</p>'}</section>`;
    el.querySelectorAll('tr[data-t]').forEach(tr => tr.addEventListener('click', () => { location.hash = '#/support/' + tr.dataset.t; }));
  }
  /* ---------------- admin team: roles and what each person has done ---------------- */
  const ROLES = { admin: 'Admin · full access', support: 'Support agent · tickets only' };
  async function teamLog(action, email, detail) {
    const entry = { admin_email: me.email, user_id: null, user_email: email, action, detail: detail || {} };
    await sb.from('momentum_admin_log').insert(entry);
    if (audit) audit.unshift(Object.assign({ at: new Date().toISOString() }, entry));
  }
  async function teamPage() {
    const main = $('main');
    if (team === null) { main.innerHTML = `<div class="crumbs">~/team</div><h1>Admin team</h1><p class="empty">The team table isn't set up yet. Run the SQL on <a href="#/setup">Setup</a>.</p><p class="small dim mono">${esc(teamErr)}</p>`; return; }
    const msgs = await sb.from('momentum_ticket_msgs').select('author,from_admin,at').eq('from_admin', true);
    const replies = msgs.error ? [] : (msgs.data || []);
    const log_ = audit || [], emails = new Set(team.map(t => t.email.toLowerCase()));
    const rows = team.map(t => Object.assign({ owner: false }, t));
    // people who used the console but aren't in the list are the built-in owner(s)
    [...new Set(log_.map(a => (a.admin_email || '').toLowerCase()).concat(me.email.toLowerCase()))].filter(e => e && !emails.has(e)).forEach(e => rows.unshift({ email: e, name: e === me.email.toLowerCase() ? 'You' : '', role: 'admin', owner: true }));
    const stat = e => {
      const mine = log_.filter(a => (a.admin_email || '').toLowerCase() === e);
      const ts = (window.MomentumSupport && MomentumSupport.tickets) || [];
      return {
        solved: mine.filter(a => a.action === 'support.solved').length,
        replies: replies.filter(m => (m.author || '').toLowerCase() === e).length,
        open: ts.filter(t => t.status !== 'closed' && (t.claimed_by || '').toLowerCase() === e).length,
        changes: mine.filter(a => !/^(support\.|admin\.login|team\.)/.test(a.action)).length,
        logins: mine.filter(a => a.action === 'admin.login').length,
        last: (mine.find(a => a.action !== 'admin.login') || mine[0] || {}).at
      };
    };
    const teamActs = log_.filter(a => /^(team\.|admin\.login|support\.solved|support\.reopened)/.test(a.action)).slice(0, 60);
    const label = a => ({ 'team.added': 'added', 'team.role': 'changed the role of', 'team.removed': 'removed', 'team.paused': 'paused', 'team.resumed': 'resumed', 'admin.login': 'logged in', 'support.solved': 'solved a ticket from', 'support.reopened': 'reopened a ticket from' })[a.action] || a.action;
    main.innerHTML = `<div class="crumbs">~/team</div><h1>Admin team</h1>
      <p class="muted"><b>Admins</b> can see and change everything. <b>Support agents</b> only see the Support inbox: they can read tickets, reply and mark them solved, but can't open the user list, edit points or data, send announcements or change settings. The database itself enforces this, not just the screen.</p>
      <section class="card" style="margin-top:12px"><div class="card-head"><h2>Add a person</h2></div>
        <form id="team-add" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;align-items:end">
          <label>Email<input name="email" type="email" required placeholder="name@example.com"></label>
          <label>Name<input name="name" placeholder="Their name"></label>
          <label>Role<select name="role"><option value="support">Support agent (tickets only)</option><option value="admin">Admin (full access)</option></select></label>
          <div class="toolbar"><button class="btn btn-primary" type="submit">Add</button></div></form>
        <p class="small dim">They then open this console, choose <b>First time? Create your admin login</b>, and sign up with that email.</p></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Team (${rows.length})</h2></div><div class="table-wrap"><table id="team-table">
        <thead><tr><th>Person</th><th>Role</th><th class="r">Tickets solved</th><th class="r">Replies</th><th class="r">Changes to users</th><th class="r">Logins</th><th>Last active</th><th></th></tr></thead><tbody>
        ${rows.map(t => { const e = t.email.toLowerCase(), s = stat(e); return `<tr data-email="${esc(e)}"><td><b>${esc(t.name || '')}</b><div class="small dim mono">${esc(t.email)}</div>${t.owner ? '' : `<div class="small dim">added ${t.added_at ? fmtTime(t.added_at) : ''}${t.added_by ? ' by ' + esc(t.added_by) : ''}</div>`}</td>
          <td>${t.owner ? '<span class="pill ok">owner</span>' : `<select class="role-sel" aria-label="Role" ${e === me.email.toLowerCase() ? 'disabled' : ''}>${Object.keys(ROLES).map(k => `<option value="${k}" ${t.role === k ? 'selected' : ''}>${k === 'admin' ? 'Admin' : 'Support'}</option>`).join('')}</select>${t.active === false ? ' <span class="pill bad">paused</span>' : ''}`}</td>
          <td class="r num">${s.solved}</td><td class="r num">${s.replies}</td><td class="r num">${s.changes}</td><td class="r num">${s.logins}</td>
          <td class="small">${s.last ? ago(s.last) : '—'}</td>
          <td>${t.owner || e === me.email.toLowerCase() ? '' : `<span style="white-space:nowrap"><button class="btn btn-sm" data-pause type="button">${t.active === false ? 'Resume' : 'Pause'}</button> <button class="btn btn-sm btn-danger" data-remove type="button">Remove</button></span>`}</td></tr>`; }).join('')}
        </tbody></table></div></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Team activity</h2><a class="small" href="#/audit">Full admin log →</a></div>
        ${teamActs.length ? `<ul class="feed">${teamActs.map(a => `<li><span class="small dim">${fmtTime(a.at)}</span> <b>${esc(a.admin_email)}</b> ${esc(label(a))} ${a.user_email ? '<span class="mono">' + esc(a.user_email) + '</span>' : ''}${a.action === 'team.added' || a.action === 'team.role' ? ' as <b>' + esc((a.detail || {}).role || '') + '</b>' : ''}${a.detail && a.detail.subject ? ' · ' + esc(a.detail.subject) : ''}</li>`).join('')}</ul>` : '<p class="empty">Nothing yet.</p>'}</section>`;
    $('team-add').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, email = f.email.value.trim().toLowerCase(), role = f.role.value;
      if (rows.some(r => r.email.toLowerCase() === email)) { toast('That person is already on the team.', true); return; }
      const row = { email, name: f.name.value.trim(), role, active: true, added_by: me.email, added_at: new Date().toISOString() };
      const { error } = await sb.from('momentum_admins').insert(row);
      if (error) { toast('Could not add: ' + error.message, true); log('team add failed: ' + error.message, 'err'); return; }
      await teamLog('team.added', email, { role, name: row.name }); log(`team · added ${email} as ${role}`, 'ok'); toast(`Added ${email} as ${role === 'admin' ? 'an admin' : 'a support agent'}.`);
      await load(true); teamPage();
    });
    main.querySelectorAll('tr[data-email]').forEach(tr => {
      const email = tr.dataset.email, sel = tr.querySelector('.role-sel'), t = team.find(x => x.email.toLowerCase() === email);
      if (sel && t) sel.addEventListener('change', async () => {
        if (!confirm(`Make ${email} ${sel.value === 'admin' ? 'an ADMIN (full access)' : 'a SUPPORT AGENT (tickets only)'}?`)) { sel.value = t.role; return; }
        const { error } = await sb.from('momentum_admins').update({ role: sel.value }).eq('email', t.email);
        if (error) { toast('Not changed: ' + error.message, true); sel.value = t.role; return; }
        await teamLog('team.role', email, { role: sel.value, was: t.role }); log(`team · ${email} is now ${sel.value}`, 'ok'); toast('Role changed. It applies the next time they load the console.'); await load(true); teamPage();
      });
      const pb = tr.querySelector('[data-pause]'); if (pb && t) pb.addEventListener('click', async () => {
        const active = t.active === false;
        const { error } = await sb.from('momentum_admins').update({ active }).eq('email', t.email);
        if (error) { toast(error.message, true); return; }
        await teamLog(active ? 'team.resumed' : 'team.paused', email, { role: t.role }); log(`team · ${active ? 'resumed' : 'paused'} ${email}`, 'ok'); await load(true); teamPage();
      });
      const rb = tr.querySelector('[data-remove]'); if (rb && t) rb.addEventListener('click', async () => {
        if (!confirm(`Remove ${email} from the team? They lose access straight away.`)) return;
        const { error } = await sb.from('momentum_admins').delete().eq('email', t.email);
        if (error) { toast(error.message, true); return; }
        await teamLog('team.removed', email, { role: t.role }); log(`team · removed ${email}`, 'ok'); toast('Removed.'); await load(true); teamPage();
      });
    });
  }
  /* ---------------- settings: seasonal events ---------------- */
  async function saveSeason(patch) {
    const row = Object.assign({ id: 1, season: null, season_ends: null, snow: true }, appSettings || {}, patch, { updated_at: new Date().toISOString(), updated_by: me.email });
    const { error } = await sb.from('momentum_settings').upsert(row, { onConflict: 'id' });
    if (error) { log('settings not saved: ' + error.message, 'err'); toast('Could not save. Run the Setup SQL first.', true); return false; }
    appSettings = row;
    await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: null, user_email: '(everyone)', action: 'settings.season', detail: { season: row.season, ends: row.season_ends, snow: row.snow } });
    log(`season · ${row.season || 'off'}${row.season_ends ? ' until ' + row.season_ends : ''}`, 'ok');
    toast(row.season ? '🎄 Christmas is on for everyone. Apps update when they next open.' : 'Seasonal theme turned off.');
    if (route[0] === 'settings') settingsPage();
    return true;
  }
  function settingsPage() {
    const st = appSettings || {}, on = st.season === 'christmas';
    const y = new Date().getFullYear(), defEnd = (new Date().getMonth() === 0 ? y : y + 1) + '-01-02';
    $('main').innerHTML = `<div class="crumbs">~/settings</div><h1>Settings</h1><p class="muted">Changes here reach everyone's app the next time it opens (or comes back to the front).</p>
      ${appSettings === null ? '<p class="empty">The settings table isn\'t set up yet. Run the SQL on <a href="#/setup">Setup</a>.</p>' : ''}
      <section class="card season ${on ? 'on' : ''}" style="margin-top:12px"><div class="card-head"><h2>🎄 Christmas event</h2><span class="pill ${on ? 'ok' : ''}">${on ? 'on' : 'off'}</span></div>
        <p class="muted">Turns the whole app festive: snowfall, twinkling lights, red and green colours and a Santa hat on the logo, a Christmas card on Today with a countdown and a small daily gift (5–20 points, once a day), and free Christmas outfits for people and MOMO (a Christmas sweater, Santa hat and reindeer antlers for the avatar, and a festive hat, holiday sweater and scarf for MOMO). People can switch the effects off for themselves in Account.</p>
        <form id="season-form" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:10px">
          <label class="row-check"><input type="checkbox" name="on" ${on ? 'checked' : ''}> Christmas event is on</label>
          <label>Ends after<input type="date" name="ends" value="${esc(st.season_ends || defEnd)}"></label>
          <label class="row-check"><input type="checkbox" name="snow" ${st.snow !== false ? 'checked' : ''}> Snowfall</label>
          <div class="toolbar"><button class="btn btn-primary" type="submit">Save</button><a class="btn" href="../momentum/?season=christmas#today" target="_blank" rel="noopener">Preview in the app</a></div>
        </form>
        <div class="toolbar" style="margin-top:14px"><button class="btn" id="xmas-greet" type="button">📣 Send a Christmas greeting (banner + phones)</button></div>
        ${st.updated_at ? `<p class="small dim">Last changed ${fmtTime(st.updated_at)} by ${esc(st.updated_by || '')}</p>` : ''}</section>`;
    $('season-form').addEventListener('submit', e => { e.preventDefault(); const f = e.target; saveSeason({ season: f.on.checked ? 'christmas' : null, season_ends: f.ends.value || null, snow: f.snow.checked }); });
    $('xmas-greet').addEventListener('click', async () => {
      if (!confirm('Send "Merry Christmas from MOMENTUM" to everyone, as a banner and a phone notification?')) return;
      await sendNews({ title: 'Merry Christmas from MOMENTUM 🎄', body: 'Thank you for every small step this year. Open the app for today\'s Christmas gift! 🎁', audience: 'all', push: true });
    });
  }
  function uTimeline(u, el) {
    const d = D(u), ev = [];
    if (u.created_at) ev.push({ at: new Date(u.created_at).getTime(), icon: '✨', text: 'Signed up' });
    (d.history || []).forEach(h => ev.push({ at: h.at, icon: h.kind === 'redeem' ? '🎁' : h.kind === 'spend' ? '🛍️' : h.kind === 'admin' ? '🛠️' : h.kind === 'undo' ? '↩️' : '⭐', text: h.label, pts: h.pts }));
    (d.redemptions || []).forEach(r => ev.push({ at: r.at, icon: '🎟️', text: 'Claimed ' + (r.title || r.rewardId) + (r.code ? ' · ' + r.code : '') }));
    Object.entries(d.log || {}).forEach(([k, l]) => {
      const at = new Date(k + 'T21:00:00').getTime();
      if (l.rest) ev.push({ at, icon: '🛋️', text: 'Rest day' });
      if (l.freeze) ev.push({ at, icon: '❄️', text: 'Streak freeze used' });
      Object.entries(l.doses || {}).forEach(([key, v]) => { if (/skip/.test(v)) { const m = (d.meds || []).find(x => x.id === key.split('@')[0]); ev.push({ at: at - 1, icon: '💊', text: 'Skipped ' + (m ? m.name + ' ' : '') + key.split('@')[1] + ' dose (' + ({ forgot: 'forgot', out: 'ran out', doctor: "doctor's advice", other: 'other' }[v.replace('skipped:', '')] || v.replace('skipped:', '')) + ')', bad: true }); } });
      if (l.scratch && l.scratch.done) ev.push({ at: at - 2, icon: '🎟️', text: 'Daily goal met, scratch card +' + l.scratch.pts });
    });
    Object.entries((d.habits || {}).badges || {}).forEach(([id, k]) => ev.push({ at: new Date(k + 'T20:00:00').getTime(), icon: '🏅', text: 'Badge: ' + id }));
    (audit || []).filter(a => a.user_id === u.id).forEach(a => ev.push({ at: new Date(a.at).getTime(), icon: '🛡️', text: 'Admin ' + a.action + ' by ' + a.admin_email, admin: true }));
    ev.sort((a, b) => b.at - a.at);
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Timeline (${ev.length} events)</h2></div>${ev.length ? `<ol class="timeline">${ev.slice(0, 400).map(e => `<li class="${e.bad ? 'bad' : ''}${e.admin ? ' adm' : ''}"><span class="t-ic" aria-hidden="true">${e.icon}</span><div><div>${esc(e.text)}${e.pts ? ` <span class="num ${e.pts > 0 ? 'pos' : 'neg'}">${e.pts > 0 ? '+' : ''}${e.pts}</span>` : ''}</div><div class="dim small mono">${fmtTime(e.at)}</div></div></li>`).join('')}</ol>` : '<p class="empty">Nothing yet.</p>'}</section>`;
  }
  function uNotes(u, el) {
    const n = notes[u.id] || { tags: [], note: '' };
    const SUGGEST = ['vip', 'needs-help', 'tester', 'caregiver', 'churn-risk', 'feedback'];
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Notes & tags</h2><span class="dim small">Only admins see these.</span></div>
      <label>Tags<div class="toolbar" id="tag-box">${(n.tags || []).map(t => `<button class="pill tag" type="button" data-rm="${esc(t)}" title="Remove">#${esc(t)} ✕</button>`).join('')}<input id="tag-in" placeholder="add tag + Enter" style="max-width:160px"></div></label>
      <div class="toolbar small" style="margin:6px 0 12px">${SUGGEST.filter(t => !(n.tags || []).includes(t)).map(t => `<button class="btn btn-sm" type="button" data-add="${t}">+ ${t}</button>`).join('')}</div>
      <label>Private note<textarea id="note-in" rows="6" maxlength="4000" placeholder="e.g. Called on 12 Dec, prefers Hindi, wants a refill reminder at 9 pm">${esc(n.note || '')}</textarea></label>
      <div class="toolbar" style="margin-top:10px"><button class="btn btn-primary" id="note-save" type="button">Save note</button><span class="dim small">${n.updated_at ? 'Last saved ' + fmtTime(n.updated_at) + ' by ' + esc(n.updated_by || '') : ''}</span></div></section>`;
    const tags = () => (notes[u.id] || {}).tags || [];
    el.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => saveNote(u, { tags: tags().filter(t => t !== b.dataset.rm) })));
    el.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => saveNote(u, { tags: [...new Set(tags().concat(b.dataset.add))] })));
    $('tag-in').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const t = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''); if (t) saveNote(u, { tags: [...new Set(tags().concat(t))] }); } });
    $('note-save').addEventListener('click', () => saveNote(u, { note: $('note-in').value }));
  }
  function uOverview(u, el) {
    const d = D(u), days = Array.from({ length: 28 }, (_, i) => daysAgo(27 - i));
    const heat = days.map(k => {
      const dl = (d.log || {})[k] || {}, t = Object.values(dl.tasks || {}).filter(x => x === 'done').length, m = Object.values(dl.doses || {}).filter(x => x === 'taken').length;
      const n = t + m, a = Math.min(1, n / 8);
      return `<div title="${k}: ${t} tasks, ${m} doses" style="background:rgba(182,238,85,${n ? 0.15 + a * 0.7 : 0.04});color:${a > 0.5 ? '#13220A' : ''}">${k.slice(8)}</div>`;
    }).join('');
    el.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">
      <section class="card"><div class="card-head"><h2>Last 28 days</h2><span class="dim small">tasks + doses per day</span></div><div class="heat">${heat}</div></section>
      <section class="card"><div class="card-head"><h2>Recent points</h2></div>${histTable((d.history || []).slice(0, 8))}</section>
      <section class="card"><div class="card-head"><h2>Today</h2></div>${todayList(d)}</section>
      <section class="card"><div class="card-head"><h2>Account</h2></div><table><tbody>
        <tr><td class="dim">Plan since</td><td>${esc((d.plan || {}).since || '—')}</td></tr><tr><td class="dim">Renews</td><td>${esc((d.plan || {}).renews || '—')}</td></tr>
        <tr><td class="dim">Language</td><td>${esc((d.settings || {}).language || 'en')}</td></tr><tr><td class="dim">Example data</td><td>${d.sample ? '<span class="pill warn">still on</span>' : 'cleared'}</td></tr>
        <tr><td class="dim">Set-up done</td><td>${d.onboarded ? 'yes' : 'no'}</td></tr><tr><td class="dim">Last sync</td><td>${fmtTime(u.updated_at)}</td></tr><tr><td class="dim">Admin edits</td><td class="num">${u.admin_rev | 0}</td></tr></tbody></table></section></div>`;
  }
  function todayList(d) {
    const dl = (d.log || {})[today()] || {};
    const tasks = (d.tasks || []).map(t => `<tr><td>${esc(t.title)}</td><td>${statusPill((dl.tasks || {})[t.id])}</td></tr>`).join('');
    const doses = (d.meds || []).flatMap(m => (m.times || []).map(tm => `<tr><td>💊 ${esc(m.name)} <span class="dim">${esc(tm)}</span></td><td>${statusPill((dl.doses || {})[m.id + '@' + tm])}</td></tr>`)).join('');
    return tasks || doses ? `<div class="table-wrap"><table><tbody>${doses}${tasks}</tbody></table></div>` : '<p class="empty">Nothing planned.</p>';
  }
  function statusPill(v) {
    if (!v) return '<span class="pill">pending</span>';
    if (v === 'done' || v === 'taken') return `<span class="pill ok">${esc(v)}</span>`;
    if (/skip|missed/.test(v)) return `<span class="pill bad">${esc(v.replace('skipped:', 'skipped · '))}</span>`;
    return `<span class="pill warn">${esc(v)}</span>`;
  }
  function histTable(list) {
    if (!list.length) return '<p class="empty">No points activity.</p>';
    return `<div class="table-wrap"><table><thead><tr><th>When</th><th>What</th><th>Type</th><th>Points</th></tr></thead><tbody>${list.map(h => `<tr><td class="small">${fmtTime(h.at)}</td><td class="wrap">${esc(h.label)}</td><td><span class="pill ${h.kind === 'admin' ? 'warn' : ''}">${esc(h.kind || '')}</span></td><td class="num ${h.pts >= 0 ? 'pos' : 'neg'}">${h.pts >= 0 ? '+' : ''}${h.pts}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function uPoints(u, el) {
    const h = D(u).history || [];
    const sum = k => h.filter(x => x.kind === k).reduce((a, x) => a + x.pts, 0);
    el.innerHTML = `<div class="kv"><div><span>Earned</span><b class="pos">+${sum('earn').toLocaleString('en-IN')}</b></div><div><span>Redeemed</span><b class="neg">${sum('redeem').toLocaleString('en-IN')}</b></div><div><span>Wardrobe</span><b class="neg">${sum('spend').toLocaleString('en-IN')}</b></div><div><span>Admin</span><b>${sum('admin').toLocaleString('en-IN')}</b></div><div><span>Undone</span><b>${sum('undo').toLocaleString('en-IN')}</b></div></div>
      <section class="card"><div class="card-head"><h2>All points history (${h.length})</h2><button class="btn btn-sm" data-act="points" type="button">± Points</button></div>${histTable(h)}</section>`;
    el.querySelector('[data-act]').addEventListener('click', () => userAction(u, 'points'));
  }
  function uTasks(u, el) {
    const ts = D(u).tasks || [];
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Tasks and routines (${ts.length})</h2></div>${ts.length ? `<div class="table-wrap"><table><thead><tr><th>Task</th><th>Category</th><th>Size</th><th>Repeat</th><th>Time</th><th>Tiny version</th><th>Done (30d)</th><th></th></tr></thead><tbody>${ts.map(t => {
      let n = 0; for (let i = 0; i < 30; i++) { const dl = (D(u).log || {})[daysAgo(i)]; if (dl && (dl.tasks || {})[t.id] === 'done') n++; }
      return `<tr><td class="wrap"><b>${esc(t.title)}</b></td><td>${esc(t.cat)}</td><td>${esc(SIZE[t.size] || t.size)}</td><td>${esc(t.repeat)}${t.date ? ' · ' + esc(t.date) : ''}</td><td class="mono">${esc(t.time || '—')}</td><td class="wrap dim">${esc(t.tiny || '')}</td><td class="num">${n}</td><td><button class="btn btn-sm" data-edit="${esc(t.id)}" type="button">Edit</button> <button class="btn btn-sm btn-danger" data-del="${esc(t.id)}" type="button">Remove</button></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="empty">No tasks.</p>'}</section>`;
    el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
      const t = ts.find(x => x.id === b.dataset.edit);
      modal('Edit task', `<label>Title<input name="title" maxlength="70" value="${esc(t.title)}" required></label><label>Size<select name="size"><option value="s">Small · 10 pts</option><option value="m">Medium · 20 pts</option><option value="l">Big · 35 pts</option></select></label><label>Time<input name="time" type="time" value="${esc(t.time || '')}"></label><label>Tiny version<input name="tiny" maxlength="70" value="${esc(t.tiny || '')}"></label>`,
        async v => { if (!v('title').trim()) return 'Add a title.'; await saveUser(u, x => { const y = x.tasks.find(z => z.id === t.id); Object.assign(y, { title: v('title').trim(), size: v('size'), time: v('time'), tiny: v('tiny').trim() }); }, 'task.edit', { task: t.title }); });
      document.querySelector('.modal select[name="size"]').value = t.size;
    }));
    el.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
      const t = ts.find(x => x.id === b.dataset.del);
      modal('Remove task?', `<p class="muted">Remove "<b>${esc(t.title)}</b>" from this user's plan. Past points stay.</p>`, async () => { await saveUser(u, x => { x.tasks = x.tasks.filter(z => z.id !== t.id); }, 'task.remove', { task: t.title }); }, 'Remove');
    }));
  }
  function uMeds(u, el) {
    const ms = D(u).meds || [];
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Medicines (${ms.length})</h2><span class="small warn" style="color:var(--warn)">Health data: view only when helping the user.</span></div>${ms.length ? `<div class="table-wrap"><table><thead><tr><th>Medicine</th><th>Dose</th><th>Times</th><th>Note</th><th>Taken (7d)</th><th>Status</th><th></th></tr></thead><tbody>${ms.map(m => {
      let t = 0, ok = 0; for (let i = 0; i < 7; i++) { const dl = (D(u).log || {})[daysAgo(i)] || {}; (m.times || []).forEach(tm => { const v = (dl.doses || {})[m.id + '@' + tm]; if (v) { t++; if (v === 'taken') ok++; } }); }
      return `<tr><td><b>${esc(m.name)}</b></td><td>${esc(m.dose || '')}</td><td class="mono">${esc((m.times || []).join(', '))}</td><td class="wrap dim">${esc(m.note || '')}</td><td class="num">${ok}/${t}</td><td>${m.paused ? '<span class="pill warn">paused</span>' : '<span class="pill ok">active</span>'}</td><td><button class="btn btn-sm" data-pause="${esc(m.id)}" type="button">${m.paused ? 'Resume' : 'Pause'}</button> <button class="btn btn-sm btn-danger" data-del="${esc(m.id)}" type="button">Remove</button></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="empty">No medicines.</p>'}<p class="muted small" style="margin:10px 0 0">Only the user (with their doctor) should change doses or times. Pause or remove here only if they ask support to.</p></section>`;
    el.querySelectorAll('[data-pause]').forEach(b => b.addEventListener('click', async () => { const m = ms.find(x => x.id === b.dataset.pause); await saveUser(u, x => { const y = x.meds.find(z => z.id === m.id); y.paused = !y.paused; }, m.paused ? 'med.resume' : 'med.pause', { medicine: m.name }); }));
    el.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { const m = ms.find(x => x.id === b.dataset.del); modal('Remove medicine?', `<p class="muted">Remove <b>${esc(m.name)}</b> from this user's schedule? Do this only if the user asked.</p>`, async () => { await saveUser(u, x => { x.meds = x.meds.filter(z => z.id !== m.id); }, 'med.remove', { medicine: m.name }); }, 'Remove'); }));
  }
  function uLog(u, el) {
    const d = D(u), keys = Object.keys(d.log || {}).sort().reverse();
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Daily log (${keys.length} days)</h2></div>${keys.length ? `<div class="table-wrap"><table><thead><tr><th>Day</th><th>Tasks done</th><th>Doses taken</th><th>Doses skipped</th><th>Details</th></tr></thead><tbody>${keys.map(k => {
      const dl = d.log[k], tv = Object.entries(dl.tasks || {}), dv = Object.entries(dl.doses || {});
      const tn = id => ((d.tasks || []).find(t => t.id === id) || {}).title || id, mn = key => { const [id, tm] = key.split('@'); return (((d.meds || []).find(m => m.id === id) || {}).name || id) + ' ' + (tm || ''); };
      return `<tr><td class="mono">${esc(k)}${d.restDay === k ? ' <span class="pill">rest</span>' : ''}</td><td class="num">${tv.filter(x => x[1] === 'done').length}</td><td class="num pos">${dv.filter(x => x[1] === 'taken').length}</td><td class="num neg">${dv.filter(x => /skip/.test(x[1])).length}</td><td class="wrap small">${tv.map(([id, v]) => esc(tn(id)) + ': ' + esc(v)).concat(dv.map(([id, v]) => '💊 ' + esc(mn(id)) + ': ' + esc(v))).join(' · ')}</td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="empty">No days logged yet.</p>'}</section>`;
  }
  function uRewards(u, el) {
    const r = D(u).redemptions || [];
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Rewards claimed (${r.length})</h2></div>${r.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Reward</th><th>Code / UPI</th><th>Value</th></tr></thead><tbody>${r.map(x => `<tr><td class="small">${fmtTime(x.at)}</td><td>${esc(x.title || x.rewardId)}</td><td class="mono">${esc(x.code || x.upi || '—')}</td><td class="num">₹${esc(x.value)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No rewards claimed.</p>'}</section>`;
  }
  function uWardrobe(u, el) {
    const d = D(u), a = d.avatar || {}, w = d.wardrobe || {};
    el.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))">
      <section class="card"><div class="card-head"><h2>Character</h2></div><pre class="code">${esc(JSON.stringify(a, null, 2))}</pre><p class="muted small">Bought: ${esc(((d.closet || {}).owned || []).join(', ') || 'nothing yet')}</p></section>
      <section class="card"><div class="card-head"><h2>MOMO</h2></div><pre class="code">${esc(JSON.stringify(w.equipped || {}, null, 2))}</pre><p class="muted small">Bought: ${esc((w.owned || []).join(', ') || 'nothing yet')}</p></section></div>`;
  }
  function uSettings(u, el) {
    const d = D(u), c = d.caregiver || {};
    el.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))">
      <section class="card"><div class="card-head"><h2>Caregiver</h2><button class="btn btn-sm" data-act="profile" type="button">Edit</button></div><table><tbody><tr><td class="dim">Name</td><td>${esc(c.name || '—')}</td></tr><tr><td class="dim">Phone</td><td class="mono">${esc(c.phone || '—')}</td></tr><tr><td class="dim">Consent given</td><td>${c.consent ? '<span class="pill ok">yes</span>' : '<span class="pill">no</span>'}</td></tr><tr><td class="dim">Alerts</td><td>${c.alerts ? 'on, after ' + (c.alertAfter || 2) + ' misses in a row' : 'off'}</td></tr></tbody></table></section>
      <section class="card"><div class="card-head"><h2>App settings</h2></div><pre class="code">${esc(JSON.stringify(d.settings || {}, null, 2))}</pre></section></div>`;
    el.querySelector('[data-act]').addEventListener('click', () => userAction(u, 'profile'));
  }
  function uAdmin(u, el) {
    const list = (audit || []).filter(a => a.user_id === u.id);
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Admin changes to this user</h2></div>${auditTable(list)}</section>`;
  }
  function uRaw(u, el) {
    el.innerHTML = `<section class="card"><div class="card-head"><h2>Raw app data</h2><span class="dim small">Edit with care. Invalid JSON is rejected.</span><button class="btn btn-primary btn-sm" id="raw-save" type="button">Save changes</button></div>
      <textarea class="raw" id="raw" spellcheck="false" aria-label="Raw app data (JSON)">${esc(JSON.stringify(D(u), null, 2))}</textarea></section>`;
    $('raw-save').addEventListener('click', () => {
      let next; try { next = JSON.parse($('raw').value); } catch (e) { toast('Invalid JSON: ' + e.message, true); return; }
      if (!next || typeof next !== 'object' || Array.isArray(next)) { toast('Data must be a JSON object.', true); return; }
      const changed = Object.keys(Object.assign({}, D(u), next)).filter(k => JSON.stringify(D(u)[k]) !== JSON.stringify(next[k]));
      if (!changed.length) { toast('Nothing changed.'); return; }
      modal('Save raw data?', `<p class="muted">Changed fields: <span class="mono">${esc(changed.join(', '))}</span></p>`, async () => { await saveUser(u, x => { Object.keys(x).forEach(k => delete x[k]); Object.assign(x, next); }, 'raw.edit', { fields: changed }); }, 'Save');
    });
  }

  /* ---- cross-user pages ---- */
  function feed() {
    const out = [];
    users.forEach(u => (D(u).history || []).forEach(h => out.push(Object.assign({ u }, h))));
    return out.sort((a, b) => (b.at || 0) - (a.at || 0));
  }
  function feedTable(list, compact) {
    if (!list.length) return '<p class="empty">No activity yet.</p>';
    return `<div class="table-wrap"><table><thead><tr><th>When</th><th>User</th><th>What</th>${compact ? '' : '<th>Type</th>'}<th>Points</th></tr></thead><tbody>${list.map(h => `<tr class="click" data-id="${esc(h.u.id)}"><td class="small">${ago(h.at)}</td><td><b>${esc(nameOf(h.u))}</b></td><td class="wrap">${esc(h.label)}</td>${compact ? '' : `<td><span class="pill">${esc(h.kind || '')}</span></td>`}<td class="num ${h.pts >= 0 ? 'pos' : 'neg'}">${h.pts >= 0 ? '+' : ''}${h.pts}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function bindRows() { document.querySelectorAll('tr.click[data-id]').forEach(tr => tr.addEventListener('click', () => { location.hash = '#/user/' + tr.dataset.id; })); }
  function activity() {
    const kind = route[1] || 'all';
    const list = feed().filter(h => kind === 'all' || h.kind === kind).slice(0, 300);
    $('main').innerHTML = `<div class="crumbs">~/activity</div><h1>Activity</h1><p class="muted">Every points event across all users, newest first.</p>
      <div class="toolbar" style="margin:12px 0">${['all', 'earn', 'redeem', 'spend', 'admin', 'undo'].map(k => `<a class="btn btn-sm ${k === kind ? 'btn-primary' : ''}" href="#/activity/${k}">${k}</a>`).join('')}</div>
      <section class="card">${feedTable(list)}</section>`;
    bindRows();
  }
  function rewards() {
    const list = [];
    users.forEach(u => (D(u).redemptions || []).forEach(r => list.push(Object.assign({ u }, r))));
    list.sort((a, b) => (b.at || 0) - (a.at || 0));
    const total = list.reduce((a, r) => a + (r.value || 0), 0);
    $('main').innerHTML = `<div class="crumbs">~/rewards</div><h1>Rewards claimed</h1><p class="muted">${list.length} claims · ₹${total.toLocaleString('en-IN')} total</p>
      <section class="card" style="margin-top:12px">${list.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>User</th><th>Reward</th><th>Code / UPI</th><th>Value</th></tr></thead><tbody>${list.map(r => `<tr class="click" data-id="${esc(r.u.id)}"><td class="small">${fmtTime(r.at)}</td><td><b>${esc(nameOf(r.u))}</b> <span class="dim small">${esc(r.u.email)}</span></td><td>${esc(r.title || r.rewardId)}</td><td class="mono">${esc(r.code || r.upi || '—')}</td><td class="num">₹${esc(r.value)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No claims yet.</p>'}</section>`;
    bindRows();
  }
  function medicines() {
    const rows = users.filter(u => (D(u).meds || []).length).map(u => ({ u, a7: adherence(D(u), 7), a30: adherence(D(u), 30), meds: D(u).meds.length, cg: (D(u).caregiver || {}).name }));
    rows.sort((x, y) => (parseInt(x.a7, 10) || 101) - (parseInt(y.a7, 10) || 101));
    $('main').innerHTML = `<div class="crumbs">~/medicines</div><h1>Medicine adherence</h1><p class="muted">Lowest 7-day adherence first, so you can see who may need a nudge.</p>
      <section class="card" style="margin-top:12px">${rows.length ? `<div class="table-wrap"><table><thead><tr><th>User</th><th>Medicines</th><th>7 days</th><th>30 days</th><th>Caregiver</th></tr></thead><tbody>${rows.map(r => `<tr class="click" data-id="${esc(r.u.id)}"><td><b>${esc(nameOf(r.u))}</b> <span class="dim small">${esc(r.u.email)}</span></td><td class="num">${r.meds}</td><td class="num ${parseInt(r.a7, 10) < 70 ? 'neg' : 'pos'}">${r.a7}</td><td class="num">${r.a30}</td><td>${esc(r.cg || '—')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No users with medicines yet.</p>'}</section>`;
    bindRows();
  }
  function insights() {
    const signed = users.length, setup = users.filter(u => D(u).onboarded).length;
    const firstTask = users.filter(u => Object.values(D(u).log || {}).some(l => Object.values(l.tasks || {}).includes('done'))).length;
    const week = users.filter(u => { for (let i = 0; i < 7; i++) if (activeDay(D(u), daysAgo(i))) return true; return false; }).length;
    const plus = users.filter(u => u.plan === 'plus').length;
    const steps = [['Signed up', signed], ['Finished setup', setup], ['Did a first task', firstTask], ['Active in the last 7 days', week], ['On Plus', plus]];
    const funnel = steps.map(([l, n], i) => `<div class="fn-row"><span>${l}</span><div class="fn-bar"><i style="width:${signed ? n / signed * 100 : 0}%"></i></div><b class="num">${n}</b><span class="dim small num">${signed ? Math.round(n / signed * 100) : 0}%${i ? ' · ' + (steps[i - 1][1] ? Math.round(n / steps[i - 1][1] * 100) : 0) + '% of previous' : ''}</span></div>`).join('');
    // weekly cohorts: users grouped by sign-up week, % active in each following week
    const wk = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    const cohorts = {};
    users.forEach(u => { if (!u.created_at) return; const k = dayKey(wk(u.created_at)); (cohorts[k] = cohorts[k] || []).push(u); });
    const keys = Object.keys(cohorts).sort().slice(-8);
    const cell = (p, n) => n === null ? '<td class="dim">·</td>' : `<td class="num" style="background:rgba(182,238,85,${0.08 + p * 0.6});color:${p > 0.55 ? '#13220A' : ''}">${Math.round(p * 100)}%</td>`;
    const rows = keys.map(k => {
      const list = cohorts[k], start = new Date(k + 'T00:00:00');
      const cells = [0, 1, 2, 3, 4].map(w => {
        const from = new Date(start); from.setDate(from.getDate() + w * 7);
        if (from > new Date()) return cell(0, null);
        const n = list.filter(u => { for (let i = 0; i < 7; i++) { const d = new Date(from); d.setDate(d.getDate() + i); if (activeDay(D(u), dayKey(d))) return true; } return false; }).length;
        return cell(n / list.length, n);
      }).join('');
      return `<tr><td class="mono">${esc(k)}</td><td class="num">${list.length}</td>${cells}</tr>`;
    }).join('');
    // daily active users, 30 days
    const days = Array.from({ length: 30 }, (_, i) => daysAgo(29 - i));
    const dau = days.map(k => users.filter(u => activeDay(D(u), k)).length), mx = Math.max(1, ...dau), W = 700, Hh = 140, bw = W / 30;
    const bars = dau.map((n, i) => `<rect x="${i * bw + 2}" y="${Hh - n / mx * (Hh - 10)}" width="${bw - 4}" height="${n / mx * (Hh - 10)}" rx="2" fill="#B6EE55"><title>${days[i]}: ${n} active</title></rect>`).join('');
    const dauToday = dau[29], mau = users.filter(u => { for (let i = 0; i < 30; i++) if (activeDay(D(u), daysAgo(i))) return true; return false; }).length;
    const streaks = users.slice().sort((a, b) => (b.streak | 0) - (a.streak | 0)).slice(0, 8);
    $('main').innerHTML = `<div class="crumbs">~/insights</div><h1>Insights</h1><p class="muted">Where people drop off, whether they come back, and who's on a roll. "Active" means at least one task done or dose taken that day.</p>
      <div class="stats"><div class="stat"><b>${dauToday}</b><span>Active today (DAU)</span></div><div class="stat"><b>${week}</b><span>Active this week (WAU)</span></div><div class="stat"><b>${mau}</b><span>Active this month (MAU)</span></div><div class="stat"><b>${mau ? Math.round(dauToday / mau * 100) : 0}%</b><span>Stickiness (DAU / MAU)</span></div></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(340px,1fr))">
        <section class="card"><div class="card-head"><h2>Funnel</h2></div><div class="funnel">${funnel}</div></section>
        <section class="card"><div class="card-head"><h2>Daily active users, 30 days</h2></div><svg class="chart" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" role="img" aria-label="Daily active users for the last 30 days">${bars}</svg></section>
        <section class="card"><div class="card-head"><h2>Weekly retention</h2><span class="dim small">by sign-up week</span></div>${keys.length ? `<div class="table-wrap"><table class="cohort"><thead><tr><th>Week of</th><th>Users</th><th>Wk 0</th><th>Wk 1</th><th>Wk 2</th><th>Wk 3</th><th>Wk 4</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="empty">No sign-ups yet.</p>'}</section>
        <section class="card"><div class="card-head"><h2>Longest streaks</h2></div>${streaks.filter(u => u.streak).length ? `<div class="table-wrap"><table><tbody>${streaks.filter(u => u.streak).map((u, i) => `<tr class="click" data-id="${esc(u.id)}"><td class="dim num">${i + 1}</td><td><b>${esc(nameOf(u))}</b></td><td class="num">🔥 ${u.streak}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No active streaks.</p>'}</section>
      </div>`;
    bindRows();
  }
  function newsPage() {
    if (news === null) { $('main').innerHTML = `<div class="crumbs">~/news</div><h1>Announcements</h1><p class="empty">The announcements table isn't set up yet. See <a href="#/setup">Setup</a>.</p>`; return; }
    $('main').innerHTML = `<div class="crumbs">~/news</div><h1>Announcements</h1><p class="muted">Send a banner to the Today screen of everyone's app (or only Basic or Plus). People can dismiss it.</p>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));margin-top:12px">
        <form class="card" id="news-form"><div class="card-head"><h2>New announcement</h2></div>
          <div class="grid" style="gap:10px"><label>Title<input name="title" maxlength="60" required placeholder="e.g. New: streak freezes ❄️"></label>
          <label>Message<textarea name="body" rows="3" maxlength="240" required placeholder="Keep it short and friendly."></textarea></label>
          <label>Who sees it<select name="aud"><option value="all">Everyone</option><option value="basic">Basic members</option><option value="plus">Plus members</option></select></label>
          <label class="row-check"><input type="checkbox" name="push" checked> Also send as a phone notification <span class="dim small">(to people who turned on reminders)</span></label>
          <div class="toolbar"><button class="btn btn-primary" type="submit">Send</button><span class="dim small">Users see it next time they open the app.</span></div></div></form>
        <section class="card"><div class="card-head"><h2>Sent (${news.length})</h2></div>${news.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Announcement</th><th>To</th><th>Status</th><th></th></tr></thead><tbody>${news.map(a => `<tr><td class="small">${fmtTime(a.at)}</td><td class="wrap"><b>${esc(a.title)}</b><div class="small muted">${esc(a.body)}</div></td><td><span class="pill">${esc(a.audience || 'all')}</span></td><td>${a.active ? '<span class="pill ok">live</span>' : '<span class="pill">ended</span>'}${a.push ? (a.pushed_at ? ' <span class="pill">📱 sent</span>' : ' <span class="pill warn">📱 sending…</span>') : ''}</td><td>${a.active ? `<button class="btn btn-sm" data-end="${esc(a.id)}" type="button">End</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing sent yet.</p>'}</section></div>`;
    $('news-form').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, title = f.title.value.trim(), body = f.body.value.trim();
      if (!title || !body) return toast('Add a title and a message.', true);
      if (await sendNews({ title, body, audience: f.aud.value, push: f.push.checked })) newsPage();
    });
    document.querySelectorAll('[data-end]').forEach(b => b.addEventListener('click', async () => {
      const { error } = await sb.from('momentum_announcements').update({ active: false }).eq('id', isNaN(+b.dataset.end) ? b.dataset.end : +b.dataset.end);
      if (error) return toast(error.message, true);
      log('announcement ended', 'ok'); await load(true); newsPage();
    }));
  }
  function auditTable(list) {
    if (audit === null) return '<p class="empty">The admin log table isn\'t set up yet. See <a href="#/setup">Setup</a>.</p>';
    if (!list.length) return '<p class="empty">No admin changes yet.</p>';
    return `<div class="table-wrap"><table><thead><tr><th>When</th><th>Admin</th><th>User</th><th>Action</th><th>Detail</th></tr></thead><tbody>${list.map(a => `<tr class="click" data-id="${esc(a.user_id)}"><td class="small">${fmtTime(a.at)}</td><td class="mono small">${esc(a.admin_email)}</td><td class="mono small">${esc(a.user_email)}</td><td><span class="pill warn">${esc(a.action)}</span></td><td class="wrap mono small">${esc(JSON.stringify(a.detail || {}))}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function auditPage() {
    $('main').innerHTML = `<div class="crumbs">~/audit</div><h1>Admin log</h1><p class="muted">Every change made from this console: who, when, to whom and what.</p><section class="card" style="margin-top:12px">${auditTable(audit || [])}</section>`;
    bindRows();
  }
  function setupPage() {
    $('main').innerHTML = `<div class="crumbs">~/setup</div><h1>Setup</h1>
      <section class="card" style="margin-top:12px"><div class="card-head"><h2>Status</h2></div><table><tbody>
        <tr><td>Read all users</td><td><span class="pill ok">working</span></td></tr>
        <tr><td>Editing users (admin_rev column)</td><td>${hasRev ? '<span class="pill ok">ready</span>' : '<span class="pill bad">run the SQL below</span>'}</td></tr>
        <tr><td>Admin log table</td><td>${audit !== null ? '<span class="pill ok">ready</span>' : '<span class="pill bad">run the SQL below</span><div class="small dim mono">' + esc(setupErr.log) + '</div>'}</td></tr>
        <tr><td>Announcements table</td><td>${news !== null ? '<span class="pill ok">ready</span>' : '<span class="pill bad">run the SQL below</span><div class="small dim mono">' + esc(setupErr.news) + '</div>'}</td></tr>
        <tr><td>Support tickets</td><td>${window.MomentumSupport && MomentumSupport.tickets !== null ? '<span class="pill ok">ready</span>' : '<span class="pill bad">run the SQL below</span>'}</td></tr>
        <tr><td>Admin team &amp; roles</td><td>${team !== null ? '<span class="pill ok">ready</span>' : '<span class="pill bad">run the SQL below</span><div class="small dim mono">' + esc(teamErr) + '</div>'}</td></tr>
        <tr><td>App settings (Christmas)</td><td>${appSettings !== null ? '<span class="pill ok">ready</span>' : '<span class="pill bad">run the SQL below</span>'}</td></tr>
        <tr><td>Phone notifications function</td><td id="st-push"><span class="pill">checking…</span></td></tr>
        <tr><td>Phones with notifications on</td><td>${pushSubs === null ? '<span class="pill bad">run the SQL below</span>' : `<b class="num">${pushSubs.length}</b> <span class="dim small">(${new Set(pushSubs.map(x => x.user_id)).size} people)</span>`}</td></tr></tbody></table></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Phone notifications</h2></div>
        <p class="muted">Sends medicine and task reminders at their time, an 8 pm "keep your streak" nudge, and announcements, even when the app is closed. Runs every 5 minutes inside Supabase. Free, no keys to copy.</p>
        <ol class="steps">
          <li>Run the One-time SQL below (it now also sets up notifications).</li>
          <li>In Supabase, open <b>Edge Functions</b> → <b>Deploy a new function</b> → <b>Via Editor</b>.</li>
          <li>Name it exactly <code>momentum-push</code>. Delete the example code, then paste the code from the <b>Copy function code</b> button. Click <b>Deploy</b>.</li>
          <li>Open the function's <b>Details</b> (or Settings), turn <b>off</b> "Verify JWT" / "Enforce JWT verification", and save. (It has its own lock, so this is safe.)</li>
          <li>Come back here and click <b>Refresh</b>. "Phone notifications function" should say <b>working</b>.</li>
          <li>On your phone, open the app → Account → turn <b>Daily reminders</b> on and allow notifications. On iPhone, add the app to your Home Screen first.</li>
        </ol>
        <div class="toolbar"><button class="btn btn-primary btn-sm" id="copy-fn" type="button">Copy function code</button><a class="btn btn-sm" href="setup/momentum-push.ts" target="_blank" rel="noopener">View code</a></div></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Test users</h2><span class="dim small">${allUsers.filter(u => u.isTest).length} in the database</span></div>
        <p class="muted">Adds ${TU.count} realistic pretend people with 3–7 weeks of history (steady, new, fading, quit, medicines, caregivers, rewards), so you can try every page. They use @example.com addresses, are marked <span class="pill test">test</span>, can't log in and never get notifications. Adding again refreshes them to today.</p>
        <div class="toolbar"><button class="btn btn-primary btn-sm" id="tu-add" type="button">Add ${TU.count} test users</button><button class="btn btn-danger btn-sm" id="tu-del" type="button">Remove test users</button>
          <label class="row-check"><input type="checkbox" id="tu-show" ${showTest ? 'checked' : ''}> Include test users in every page</label></div></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>One-time SQL</h2><button class="btn btn-sm" id="copy-sql" type="button">Copy</button></div>
        <p class="muted">Open Supabase → SQL Editor → New query, paste this, and click Run. It lets admins edit users and records every change. Safe to run more than once.</p>
        <pre class="code" id="sql">${esc(SQL)}</pre></section>`;
    $('copy-sql').addEventListener('click', () => { navigator.clipboard.writeText(SQL).then(() => toast('SQL copied.')); });
    $('copy-fn').addEventListener('click', async () => {
      try { const code = await (await fetch('setup/momentum-push.ts', { cache: 'no-cache' })).text(); await navigator.clipboard.writeText(code); toast('Function code copied. Paste it in Supabase.'); }
      catch (e) { toast('Could not copy. Use "View code" and copy it from there.', true); }
    });
    $('tu-add').addEventListener('click', () => testUsers(true));
    $('tu-del').addEventListener('click', () => testUsers(false));
    $('tu-show').addEventListener('change', e => { showTest = e.target.checked; try { localStorage.setItem('momentum.admin.showTest', showTest ? '1' : '0'); } catch (err) { /* ignore */ } load(true).then(setupPage); });
    checkPushFn();
  }
  async function checkPushFn() {
    const el = $('st-push'); if (!el) return;
    try {
      const r = await fetch(SB_URL + '/functions/v1/momentum-push?key');
      let j = null; try { j = await r.json(); } catch (e) { j = null; }
      el.innerHTML = j && j.publicKey ? '<span class="pill ok">working</span>' : `<span class="pill bad">not deployed yet</span><div class="small dim mono">${esc(r.status + ' ' + (j && j.error ? j.error : r.statusText || ''))}</div>`;
    } catch (e) { if ($('st-push')) $('st-push').innerHTML = '<span class="pill bad">not deployed yet</span><div class="small dim mono">see the steps below</div>'; }
  }
  async function testUsers(add) {
    if (!add && !confirm('Remove all test users? Real users are not touched.')) return;
    const btn = $(add ? 'tu-add' : 'tu-del'); btn.disabled = true; btn.textContent = add ? 'Adding…' : 'Removing…';
    const { data, error } = add ? await sb.rpc('momentum_add_test_users', { rows: TU.make() }) : await sb.rpc('momentum_remove_test_users');
    if (error) { log((add ? 'add' : 'remove') + ' test users failed: ' + error.message, 'err'); toast(/function|schema cache/i.test(error.message) ? 'Run the One-time SQL first (it adds the test-user tools).' : error.message, true); btn.disabled = false; btn.textContent = add ? 'Add test users' : 'Remove test users'; return; }
    await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: null, user_email: '(test users)', action: add ? 'testusers.add' : 'testusers.remove', detail: { count: data } });
    log(`${add ? 'added' : 'removed'} ${data} test users`, 'ok'); toast(add ? `${data} test users added. Try Insights and Users.` : `${data} test users removed.`);
    await load(true); setupPage();
  }
  const SQL = `-- MOMENTUM admin: editing, admin log, notes & tags, announcements, phone notifications, test users,
-- admin team & roles, Christmas settings, support tickets
-- Run in Supabase → SQL Editor. Safe to run again.
alter table public.momentum_users add column if not exists admin_rev integer not null default 0;

drop policy if exists "admins can update users" on public.momentum_users;
create policy "admins can update users" on public.momentum_users
  for update using (public.is_momentum_admin()) with check (public.is_momentum_admin());

drop policy if exists "admins can delete users" on public.momentum_users;
create policy "admins can delete users" on public.momentum_users
  for delete using (public.is_momentum_admin());

create table if not exists public.momentum_admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_email text not null,
  user_id uuid,
  user_email text,
  action text not null,
  detail jsonb not null default '{}'::jsonb
);
alter table public.momentum_admin_log enable row level security;

drop policy if exists "admins read admin log" on public.momentum_admin_log;
create policy "admins read admin log" on public.momentum_admin_log
  for select using (public.is_momentum_admin());

drop policy if exists "admins write admin log" on public.momentum_admin_log;
create policy "admins write admin log" on public.momentum_admin_log
  for insert with check (public.is_momentum_admin());

-- Private notes and tags per user (admins only)
create table if not exists public.momentum_admin_notes (
  user_id uuid primary key,
  tags text[] not null default '{}',
  note text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.momentum_admin_notes enable row level security;
drop policy if exists "admins manage notes" on public.momentum_admin_notes;
create policy "admins manage notes" on public.momentum_admin_notes
  for all using (public.is_momentum_admin()) with check (public.is_momentum_admin());

-- Announcements shown as a banner in the app (everyone can read; admins write)
create table if not exists public.momentum_announcements (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  title text not null,
  body text not null,
  audience text not null default 'all',
  active boolean not null default true,
  by text
);
alter table public.momentum_announcements enable row level security;
drop policy if exists "anyone reads announcements" on public.momentum_announcements;
create policy "anyone reads announcements" on public.momentum_announcements
  for select using (true);
drop policy if exists "admins manage announcements" on public.momentum_announcements;
create policy "admins manage announcements" on public.momentum_announcements
  for all using (public.is_momentum_admin()) with check (public.is_momentum_admin());

-- Phone notifications ------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
alter table public.momentum_announcements add column if not exists push boolean not null default false;
alter table public.momentum_announcements add column if not exists pushed_at timestamptz;

create table if not exists public.momentum_push_subs (
  endpoint text primary key,
  user_id uuid not null,
  sub jsonb not null,
  tz text not null default 'Asia/Kolkata',
  created_at timestamptz not null default now()
);
alter table public.momentum_push_subs enable row level security;
drop policy if exists "users manage own phones" on public.momentum_push_subs;
create policy "users manage own phones" on public.momentum_push_subs
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "admins see phones" on public.momentum_push_subs;
create policy "admins see phones" on public.momentum_push_subs
  for select using (public.is_momentum_admin());

create table if not exists public.momentum_push_sent (
  user_id uuid not null, day date not null, key text not null, at timestamptz not null default now(),
  primary key (user_id, day, key)
);
alter table public.momentum_push_sent enable row level security;

create table if not exists public.momentum_push_config (
  id int primary key default 1 check (id = 1),
  vapid_public text, vapid_private text,
  cron_secret text not null default gen_random_uuid()::text
);
alter table public.momentum_push_config enable row level security;
insert into public.momentum_push_config (id) values (1) on conflict (id) do nothing;

-- run the momentum-push function every 5 minutes
select cron.unschedule(jobid) from cron.job where jobname = 'momentum-push';
select cron.schedule('momentum-push', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://jjekohxdlpojvkmxbzcn.supabase.co/functions/v1/momentum-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select cron_secret from public.momentum_push_config where id = 1)),
    body := '{}'::jsonb)
$job$);

-- Test users (pretend people for trying the console; marked data.testUser) -----
create or replace function public.momentum_add_test_users(rows jsonb) returns int
language plpgsql security definer set search_path = public, auth, extensions as $fn$
declare r jsonb; n int := 0;
begin
  if not public.is_momentum_admin() then raise exception 'admins only'; end if;
  for r in select * from jsonb_array_elements(rows) loop
    if (r->>'id') not like '7e57a001-%' or (r->>'email') not like '%@example.com' then raise exception 'not a test user'; end if;
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', (r->>'id')::uuid, 'authenticated', 'authenticated', r->>'email', '', now(),
      (r->>'created_at')::timestamptz, now(), '{"provider":"email","providers":["email"],"momentum_test":true}', jsonb_build_object('name', r->>'name'), '', '', '', '')
    on conflict (id) do nothing;
    delete from public.momentum_users where id = (r->>'id')::uuid;
    insert into public.momentum_users (id, email, name, goals, plan, points, lifetime, tasks_count, meds_count, done_today, doses_today, avatar, data, admin_rev, created_at, updated_at, last_seen)
    select id, email, name, goals, plan, points, lifetime, tasks_count, meds_count, done_today, doses_today, avatar, data, admin_rev, created_at, updated_at, last_seen
    from jsonb_populate_record(null::public.momentum_users, r);
    n := n + 1;
  end loop;
  return n;
end $fn$;
create or replace function public.momentum_remove_test_users() returns int
language plpgsql security definer set search_path = public, auth as $fn$
declare n int;
begin
  if not public.is_momentum_admin() then raise exception 'admins only'; end if;
  delete from public.momentum_admin_notes where user_id::text like '7e57a001-%';
  delete from public.momentum_users where id::text like '7e57a001-%' and email like '%@example.com';
  get diagnostics n = row_count;
  delete from auth.users where id::text like '7e57a001-%' and email like '%@example.com';
  return n;
end $fn$;
revoke all on function public.momentum_add_test_users(jsonb) from public, anon;
revoke all on function public.momentum_remove_test_users() from public, anon;
grant execute on function public.momentum_add_test_users(jsonb) to authenticated;
grant execute on function public.momentum_remove_test_users() to authenticated;

-- Admin team and roles ------------------------------------------------------
-- 'admin' = full access. 'support' = support inbox only (can't read or change user data).
create table if not exists public.momentum_admins (
  email text primary key,
  name text not null default '',
  role text not null default 'support' check (role in ('admin', 'support')),
  active boolean not null default true,
  added_by text,
  added_at timestamptz not null default now()
);
alter table public.momentum_admins enable row level security;
-- Keep whoever is admin today (the owner) as a built-in admin, then let the list add more.
do $do$
declare def text;
begin
  if to_regprocedure('public.momentum_is_owner()') is null then
    def := pg_get_functiondef('public.is_momentum_admin()'::regprocedure);
    def := replace(def, 'public.is_momentum_admin()', 'public.momentum_is_owner()');
    execute def;
  end if;
end $do$;
create or replace function public.momentum_team_role() returns text
language sql stable security definer set search_path = public as $fn$
  select role from public.momentum_admins
  where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active limit 1
$fn$;
create or replace function public.is_momentum_admin() returns boolean
language sql stable security definer set search_path = public as $fn$
  select coalesce(public.momentum_is_owner(), false) or coalesce(public.momentum_team_role() = 'admin', false)
$fn$;
create or replace function public.is_momentum_staff() returns boolean
language sql stable security definer set search_path = public as $fn$
  select public.is_momentum_admin() or coalesce(public.momentum_team_role() = 'support', false)
$fn$;
create or replace function public.momentum_my_role() returns text
language sql stable security definer set search_path = public as $fn$
  select case when public.is_momentum_admin() then 'admin' when public.momentum_team_role() = 'support' then 'support' end
$fn$;
drop policy if exists "admins manage team" on public.momentum_admins;
create policy "admins manage team" on public.momentum_admins
  for all using (public.is_momentum_admin()) with check (public.is_momentum_admin());
-- support agents may add their own entries to the admin log (logins, solved tickets)
drop policy if exists "staff write own log" on public.momentum_admin_log;
create policy "staff write own log" on public.momentum_admin_log
  for insert with check (public.is_momentum_staff() and lower(admin_email) = lower(auth.jwt() ->> 'email'));

-- App settings (seasonal events such as Christmas) ---------------------------
create table if not exists public.momentum_settings (
  id int primary key default 1 check (id = 1),
  season text,
  season_ends date,
  snow boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.momentum_settings enable row level security;
drop policy if exists "anyone reads settings" on public.momentum_settings;
create policy "anyone reads settings" on public.momentum_settings for select using (true);
drop policy if exists "admins manage settings" on public.momentum_settings;
create policy "admins manage settings" on public.momentum_settings
  for all using (public.is_momentum_admin()) with check (public.is_momentum_admin());

-- Support tickets (Account → Help & support in the app) ------------------------
create table if not exists public.momentum_tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid(),
  email text, name text,
  subject text not null,
  category text not null default 'other',
  status text not null default 'open',
  last_from text not null default 'user',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  user_seen_at timestamptz, admin_seen_at timestamptz,
  claimed_by text, solved_by text, solved_at timestamptz
);
alter table public.momentum_tickets add column if not exists claimed_by text;
alter table public.momentum_tickets add column if not exists solved_by text;
alter table public.momentum_tickets add column if not exists solved_at timestamptz;
alter table public.momentum_tickets enable row level security;
drop policy if exists "people manage own tickets" on public.momentum_tickets;
create policy "people manage own tickets" on public.momentum_tickets
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "staff manage tickets" on public.momentum_tickets;
create policy "staff manage tickets" on public.momentum_tickets
  for all using (public.is_momentum_staff()) with check (public.is_momentum_staff());

create table if not exists public.momentum_ticket_msgs (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references public.momentum_tickets(id) on delete cascade,
  user_id uuid,
  from_admin boolean not null default false,
  author text,
  body text not null check (length(body) between 1 and 4000),
  at timestamptz not null default now()
);
create index if not exists momentum_ticket_msgs_ticket on public.momentum_ticket_msgs (ticket_id, at);
alter table public.momentum_ticket_msgs enable row level security;
drop policy if exists "people read own ticket messages" on public.momentum_ticket_msgs;
create policy "people read own ticket messages" on public.momentum_ticket_msgs
  for select using (exists (select 1 from public.momentum_tickets t where t.id = ticket_id and t.user_id = auth.uid()));
drop policy if exists "people write own ticket messages" on public.momentum_ticket_msgs;
create policy "people write own ticket messages" on public.momentum_ticket_msgs
  for insert with check (from_admin = false and user_id = auth.uid()
    and exists (select 1 from public.momentum_tickets t where t.id = ticket_id and t.user_id = auth.uid()));
drop policy if exists "staff manage ticket messages" on public.momentum_ticket_msgs;
create policy "staff manage ticket messages" on public.momentum_ticket_msgs
  for all using (public.is_momentum_staff()) with check (public.is_momentum_staff());

grant select, insert, update, delete on public.momentum_admins to authenticated;
grant select on public.momentum_settings to anon, authenticated;
grant insert, update on public.momentum_settings to authenticated;
grant select, insert, update on public.momentum_tickets to authenticated;
grant select, insert on public.momentum_ticket_msgs to authenticated;
grant execute on function public.momentum_my_role() to authenticated;
grant execute on function public.is_momentum_staff() to authenticated;
grant select on public.momentum_tickets, public.momentum_ticket_msgs to service_role;

-- Let signed-in users and the app reach these tables (row level security above still decides who sees what)
grant select, insert on public.momentum_admin_log to authenticated;
grant select, insert, update, delete on public.momentum_admin_notes to authenticated;
grant select on public.momentum_announcements to anon, authenticated;
grant insert, update, delete on public.momentum_announcements to authenticated;
grant select, update, delete on public.momentum_users to authenticated;
grant select, insert, update, delete on public.momentum_push_subs to authenticated;
grant all on public.momentum_push_subs, public.momentum_push_sent, public.momentum_push_config to service_role;
grant select on public.momentum_users to service_role;
grant select, update on public.momentum_announcements to service_role;

-- Make the API see the new tables straight away
notify pgrst, 'reload schema';`;

  boot();
})();
