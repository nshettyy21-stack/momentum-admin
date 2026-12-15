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

  let me = null, access = null, roles = [], approvals = [], ledger = null, rejects = [], team = null, teamErr = '', appSettings = null, users = [], allUsers = [], pushSubs = null, offers = null, referrals = null, audit = [], notes = {}, news = null, filterTag = '', timer = null, sortK = 'last_seen', sortDir = -1, filterPlan = 'all', query = '';
  let route = ['overview'], uTab = 'overview';
  const D = u => u.data || {};
  function activeDay(d, k) { const l = (d.log || {})[k]; return !!(l && (l.rest || l.freeze || Object.values(l.tasks || {}).includes('done') || Object.values(l.doses || {}).includes('taken'))); }
  function streakOf(d) { let i = activeDay(d, today()) ? 0 : 1, n = 0; while (n < 3660 && activeDay(d, daysAgo(i))) { n++; i++; } return n; }
  const nameOf = u => u.name || (D(u).avatar || {}).name || (u.email || '').split('@')[0] || '—';

  /* ---------------- access: what this person may see (1) and change (2), area by area ---------------- */
  const AREAS = [['support', 'Support tickets', 'Read and answer tickets'], ['users', 'Users & profiles', 'Profiles, tasks, points history, notes'], ['health', 'Health data', 'Medicines and doses (sensitive)'], ['points', 'Points & rewards', 'Verified points, payouts, red flags'], ['news', 'Announcements', 'Banners and phone notifications'], ['settings', 'App settings', 'Christmas, points rules, setup'], ['team', 'Admin team & roles', 'People and their roles'], ['log', 'Admin log', 'Who did what']];
  const ALL = lv => Object.fromEntries(AREAS.map(([a]) => [a, lv]));
  const can = (area, n) => !!access && (access.owner || ((access.perms || {})[area] | 0) >= (n || 1));
  const isFull = () => !!access && (access.owner || AREAS.every(([a]) => can(a, 2)));
  // which area each page needs
  const PAGE_AREA = { overview: 'users', insights: 'users', users: 'users', user: 'users', activity: 'users', rewards: 'users', medicines: 'health', support: 'support', safety: 'points', news: 'news', audit: 'log', team: 'team', settings: 'settings', setup: 'settings', approvals: 'approvals', offers: 'points' };
  const pageOk = p => p === 'approvals' ? (can('points', 2) || can('users', 2)) : p === 'setup' ? can('settings', 2) : can(PAGE_AREA[p] || 'users');
  const firstPage = () => ['overview', 'support', 'safety', 'news', 'team', 'settings', 'audit', 'medicines'].find(pageOk) || 'support';
  function applyNav() {
    document.querySelectorAll('.side .nav').forEach(a => { const p = a.getAttribute('href').replace('#/', ''); a.hidden = !pageOk(p); });
    const lvlName = n => n >= 2 ? 'edit' : n ? 'view' : '';
    $('who').textContent = me.email + (access.owner ? ' · owner' : isFull() ? '' : ' · ' + (access.role_name || 'team'));
    $('who').title = AREAS.map(([a, l]) => `${l}: ${lvlName(access.owner ? 2 : (access.perms || {})[a] | 0) || 'no access'}`).join('\n');
  }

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
    // newest database: roles with permissions; older ones: admin / support; oldest: admin only
    let acc = null;
    const r = await sb.rpc('momentum_my_access');
    if (!r.error) acc = r.data || null;
    else {
      const r2 = await sb.rpc('momentum_my_role');
      const role = !r2.error ? r2.data : ((await sb.rpc('is_momentum_admin')).data ? 'admin' : null);
      if (role) acc = { owner: false, role, role_name: role === 'admin' ? 'Admin' : 'Support agent', perms: role === 'admin' ? ALL(2) : Object.assign(ALL(0), { support: 2 }) };
    }
    if (!acc || !(acc.owner || Object.values(acc.perms || {}).some(v => v > 0))) { await sb.auth.signOut(); showLogin('This account does not have admin access.'); return; }
    me = user; access = acc;
    $('login').hidden = true; $('app').hidden = false;
    applyNav();
    log(`session started as ${user.email} (${acc.owner ? 'owner' : acc.role_name || 'team'})`, 'dim');
    sb.from('momentum_admin_log').insert({ admin_email: user.email, user_id: null, user_email: null, action: 'admin.login', detail: { role: acc.role || (acc.owner ? 'owner' : null) } }).then(() => {}, () => {});
    const want = (location.hash.replace(/^#\/?/, '') || '').split('/')[0];
    if (!want || !pageOk(want)) location.hash = '#/' + firstPage();
    await load();
    clearInterval(timer); timer = setInterval(() => load(true), 30000);
    if (window.MomentumSupport) MomentumSupport.mount({ sb, esc, ago, fmtTime, toast, log, me: () => me, canEdit: () => can('support', 2), userById: id => allUsers.find(u => u.id === id) });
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
    const skip = () => Promise.resolve({ data: null, error: { message: 'no access' } });
    if (can('users')) {
      // editors read the table; viewers get a copy with contact details masked (and no health data without health access)
      const res = can('users', 2) ? await sb.from('momentum_users').select('*').order('last_seen', { ascending: false }) : await sb.rpc('momentum_staff_users');
      if (res.error) { log('load failed: ' + res.error.message, 'err'); return; }
      allUsers = res.data || [];
      hasRev = !can('users', 2) || allUsers.length === 0 || 'admin_rev' in allUsers[0];
    } else allUsers = [];
    allUsers.forEach(u => { u.isTest = TU.isTest(u); });
    users = showTest ? allUsers : allUsers.filter(u => !u.isTest);
    const a = can('log') ? await sb.from('momentum_admin_log').select('*').order('at', { ascending: false }).limit(500) : { data: [], error: null };
    audit = a.error ? null : (a.data || []); setupErr.log = a.error ? a.error.message : '';
    const n = can('users') ? await sb.from('momentum_admin_notes').select('*') : { data: [] };
    notes = {}; (n.error ? [] : n.data || []).forEach(r => { notes[r.user_id] = r; });
    const an = await sb.from('momentum_announcements').select('*').order('at', { ascending: false });
    news = an.error ? null : (an.data || []);
    const st = await sb.from('momentum_settings').select('*').eq('id', 1).maybeSingle();
    appSettings = st.error ? null : (st.data || {}); setupErr.news = an.error ? an.error.message : '';
    if (!quiet && (a.error || an.error)) log('setup check: ' + [setupErr.log, setupErr.news].filter(Boolean).join(' | '), 'err');
    allUsers.forEach(u => { u.streak = streakOf(D(u)); u.tags = (notes[u.id] || {}).tags || []; });
    const lg = can('points') ? await sb.from('momentum_points').select('*').order('at', { ascending: false }).limit(20000) : await skip();
    ledger = lg.error ? null : (lg.data || []);
    const rj = can('points') ? await sb.from('momentum_points_rejects').select('*').order('at', { ascending: false }).limit(2000) : await skip();
    rejects = rj.error ? [] : (rj.data || []);
    const tm = can('team') ? await sb.from('momentum_admins').select('*').order('added_at', { ascending: true }) : await skip();
    team = tm.error ? null : (tm.data || []); teamErr = tm.error ? tm.error.message : '';
    const rl = can('team') ? await sb.from('momentum_roles').select('*') : await skip();
    roles = rl.error ? [{ id: 'admin', name: 'Admin', perms: ALL(2), builtin: true }, { id: 'support', name: 'Support agent', perms: Object.assign(ALL(0), { support: 2 }), builtin: true }] : (rl.data || []).sort((x, y) => (y.builtin - x.builtin) || String(x.name).localeCompare(y.name));
    const ap = await sb.from('momentum_approvals').select('*').order('requested_at', { ascending: false }).limit(200);
    approvals = ap.error ? [] : (ap.data || []);
    const nAp = approvals.filter(x => x.status === 'pending' && x.requested_by !== me.email).length, apEl = $('n-approvals');
    if (apEl) { apEl.textContent = nAp || ''; apEl.classList.toggle('hot', nAp > 0); }
    const of = can('points') ? await sb.from('momentum_rewards').select('*').eq('limited', true).order('created_at', { ascending: false }) : await skip();
    offers = of.error ? null : (of.data || []);
    const rf = can('points') ? await sb.from('momentum_referrals').select('*').order('created_at', { ascending: false }).limit(2000) : await skip();
    referrals = rf.error ? null : (rf.data || []);
    const ps = can('settings') ? await sb.from('momentum_push_subs').select('user_id') : await skip();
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
    'season diwali | holi | newyear | halloween | sankranti | christmas | off   festival mode',
    'tickets                     list open support tickets',
    'safety                      red flags, photo proof and payouts',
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
    const CMD_AREA = { tickets: ['support', 1], support: ['support', 1], points: ['points', 2], plan: ['users', 2], tag: ['users', 2], untag: ['users', 2], announce: ['news', 2], season: ['settings', 2], users: ['users', 1], open: ['users', 1], stats: ['users', 1], insights: ['users', 1], news: ['news', 1], activity: ['users', 1], rewards: ['users', 1], audit: ['log', 1], setup: ['settings', 2], overview: ['users', 1], team: ['team', 1], settings: ['settings', 1], safety: ['points', 1], approvals: ['points', 1] };
    const need = CMD_AREA[(cmd || '').toLowerCase()];
    if (need && !can(need[0], need[1])) { log(`Your role can't use "${cmd}" (needs ${need[1] > 1 ? 'edit' : 'view'} access to ${(AREAS.find(x => x[0] === need[0]) || [])[1] || need[0]}).`, 'err'); return; }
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
      case 'insights': case 'news': case 'support': case 'settings': case 'safety': case 'approvals': location.hash = '#/' + cmd.toLowerCase(); break;
      case 'season': {
        const v = (args[0] || '').toLowerCase();
        if (v !== 'off' && !FESTIVALS[v]) { log('usage: season ' + Object.keys(FESTIVALS).join(' | ') + ' | off', 'err'); break; }
        const d = festDates(v);
        await saveSeason(v === 'off' ? { season: null, season_day: null, season_ends: null } : { season: v, season_day: d.day || null, season_ends: d.ends || null }); break;
      }
      case 'stats': { const t = totals(); Object.entries(t).forEach(([k, v]) => log(k.padEnd(22) + v)); break; }
      default: log('unknown command: ' + cmd + '  (type help)', 'err');
    }
  }

  /* ---------------- actions ---------------- */
  async function askApproval(kind, u, payload, what) {
    const { data: id, error } = await sb.rpc('momentum_request_approval', { p_kind: kind, p_user: u ? u.id : null, p_user_email: u ? u.email : null, p_payload: payload });
    if (error) { toast('Could not ask for approval: ' + error.message, true); return false; }
    log(`approval #${id} requested: ${what}`, 'ok'); toast('Sent for approval. Another admin needs to approve it (Approvals page).');
    await load(true); return true;
  }
  async function adjustPoints(u, n, reason) {
    if (Math.abs(n) > 1000 && !access.owner) return askApproval('points', u, { pts: n, reason }, `${n > 0 ? '+' : ''}${n} points for ${u.email}`);
    const okSaved = await saveUser(u, d => {
      d.points = Math.max(0, (d.points | 0) + n);
      d.history = d.history || [];
      d.history.unshift({ day: today(), at: Date.now(), label: reason, pts: n, kind: 'admin' });
      d.history = d.history.slice(0, 200);
    }, 'points', { change: n, reason });
    // verified points: the change goes into the ledger too, so the app keeps it
    if (okSaved && ledger) {
      const row = { user_id: u.id, day: today(), kind: 'admin', status: 'ok', ref: 'admin:' + Date.now(), label: reason, pts: n, meta: { by: me.email } };
      const { error } = await sb.from('momentum_points').insert(row);
      if (error) log('ledger not updated: ' + error.message, 'err'); else ledger.push(Object.assign({ at: new Date().toISOString(), status: 'ok' }, row));
    }
    return okSaved;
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
  /** Remove the edit controls this person's role doesn't allow (the database refuses them anyway). */
  const EDIT_ONLY = [
    ['users', '[data-act="plan"], [data-act="profile"], [data-edit], [data-del], #note-save, #tag-in, [data-rm], #raw-save, #team-add-users'],
    ['points', '[data-act="points"], [data-void], [data-pay]'],
    ['health', '[data-pause], [data-del-med]'],
    ['news', '#news-form, [data-end]'],
    ['settings', '#season-form button[type=submit], #rules-form button[type=submit], #xmas-greet, #tu-add, #tu-del'],
    ['team', '#team-add, .role-sel, [data-pause-member], [data-remove], #role-new, [data-role-edit], [data-role-copy], [data-role-del]']
  ];
  function enforce(root) {
    if (!access) return;
    root = root || $('main');
    EDIT_ONLY.forEach(([area, sel]) => { if (!can(area, 2)) root.querySelectorAll(sel).forEach(el => el.remove()); });
    if (!can('users', 2)) root.querySelectorAll('[data-act="delete"]').forEach(el => el.remove());
    root.querySelectorAll('textarea#note-in, #raw').forEach(t => { if (!can('users', 2)) t.readOnly = true; });
  }
  function render() {
    if (!me) return;
    if (!pageOk(route[0] || 'overview')) { location.hash = '#/' + firstPage(); return; }
    const v = { approvals: approvalsPage, offers: offersPage, safety: safetyPage, team: teamPage, overview, insights, support: () => window.MomentumSupport && MomentumSupport.page(route), settings: settingsPage, news: newsPage, users: usersPage, user: userPage, activity, rewards, medicines, audit: auditPage, setup: setupPage }[route[0]] || overview;
    v(); enforce();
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
      <div class="tabs" role="tablist">${U_TABS.filter(([k]) => tabOk(k)).map(([k, l]) => `<button class="tab" role="tab" type="button" data-tab="${k}" aria-selected="${uTab === k}">${l}</button>`).join('')}</div>
      <div id="u-body"></div>`;
    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => { uTab = b.dataset.tab; history.replaceState(null, '', '#/user/' + u.id + '/' + uTab); userPage(); }));
    document.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => userAction(u, b.dataset.act)));
    if (!tabOk(uTab)) uTab = 'overview';
    if (u.masked) { const h = document.querySelector('.u-head .mono'); if (h) h.insertAdjacentHTML('beforeend', ' · <button class="btn btn-sm" id="reveal" type="button">👁 Reveal contact details</button>'); $('reveal').addEventListener('click', async () => { const { data, error } = await sb.rpc('momentum_reveal', { p_user: u.id }); if (error || !data) { toast('Could not reveal: ' + ((error && error.message) || 'not found'), true); return; } u.email = data.email; if (data.phone && D(u).caregiver) D(u).caregiver.phone = data.phone; u.masked = false; log(`revealed contact details of ${data.email} (logged)`, 'ok'); userPage(); }); }
    ({ overview: uOverview, timeline: uTimeline, notes: uNotes, support: uSupport, points: uPoints, tasks: uTasks, meds: uMeds, log: uLog, rewards: uRewards, wardrobe: uWardrobe, settings: uSettings, admin: uAdmin, raw: uRaw }[uTab] || uOverview)(u, $('u-body'));
    enforce();
  }
  const tabOk = k => ({ meds: can('health'), log: can('health'), support: can('support'), admin: can('log'), raw: can('users', 2) && can('health'), points: true }[k] !== false);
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
        if (!access.owner) { await askApproval('delete', u, {}, 'delete data of ' + u.email); return; }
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
    const rows = team.map(t => Object.assign({}, t));
    // people who used the console but aren't on the list are built-in owners
    [...new Set(log_.map(a => (a.admin_email || '').toLowerCase()).concat(me.email.toLowerCase()))].filter(e => e && !emails.has(e) && (e !== me.email.toLowerCase() || access.owner)).forEach(e => rows.unshift({ email: e, name: e === me.email.toLowerCase() ? 'You' : '', role: 'admin', owner: true, builtinOwner: true }));
    const roleName = id => (roles.find(r => r.id === id) || {}).name || id;
    const stat = e => {
      const mine = log_.filter(a => (a.admin_email || '').toLowerCase() === e);
      return {
        solved: mine.filter(a => a.action === 'support.solved').length,
        replies: replies.filter(m => (m.author || '').toLowerCase() === e).length,
        changes: mine.filter(a => !/^(support\.|admin\.login|team\.|role\.|reveal|approval\.)/.test(a.action)).length,
        logins: mine.filter(a => a.action === 'admin.login').length,
        last: (mine.find(a => a.action !== 'admin.login') || mine[0] || {}).at
      };
    };
    const lv = (r, a) => ((r.perms || {})[a] | 0);
    const chip = n => n >= 2 ? '<span class="lv lv2">Edit</span>' : n ? '<span class="lv lv1">View</span>' : '<span class="lv lv0">—</span>';
    const teamActs = log_.filter(a => /^(team\.|role\.|admin\.login|support\.solved|support\.reopened|approval\.|reveal)/.test(a.action)).slice(0, 60);
    const label = a => ({ 'team.added': 'added', 'team.role': 'changed the role of', 'team.removed': 'removed', 'team.paused': 'paused', 'team.resumed': 'resumed', 'admin.login': 'logged in', 'support.solved': 'solved a ticket from', 'support.reopened': 'reopened a ticket from', 'role.created': 'created the role', 'role.changed': 'changed the role', 'role.deleted': 'deleted the role', 'approval.requested': 'asked for approval for', 'approval.approved': 'approved a request for', 'approval.rejected': 'rejected a request for', reveal: 'revealed the contact details of' })[a.action] || a.action;
    main.innerHTML = `<div class="crumbs">~/team</div><h1>Admin team</h1>
      <p class="muted">Give each person a <b>role</b>. A role decides what they can <b>view</b> and <b>edit</b> in every area, and the database enforces it. Nobody can give more access than they have, change their own access, or change an owner.</p>
      <section class="card" style="margin-top:12px"><div class="card-head"><h2>Roles (${roles.length})</h2><button class="btn btn-primary btn-sm" id="role-new" type="button">+ New role</button></div>
        <div class="table-wrap"><table class="roles"><thead><tr><th>Role</th>${AREAS.map(([, l]) => `<th class="c">${esc(l.split(' ')[0])}</th>`).join('')}<th class="r">People</th><th></th></tr></thead><tbody>
        ${roles.map(r => `<tr data-role="${esc(r.id)}"><td><b>${esc(r.name)}</b>${r.builtin ? ' <span class="pill">built-in</span>' : ''}</td>${AREAS.map(([a]) => `<td class="c">${chip(lv(r, a))}</td>`).join('')}<td class="r num">${team.filter(t => t.role === r.id).length}</td>
          <td style="white-space:nowrap"><button class="btn btn-sm" data-role-copy="${esc(r.id)}" type="button">Copy</button>${r.builtin ? '' : ` <button class="btn btn-sm" data-role-edit="${esc(r.id)}" type="button">Edit</button> <button class="btn btn-sm btn-danger" data-role-del="${esc(r.id)}" type="button">Delete</button>`}</td></tr>`).join('')}
        </tbody></table></div></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Add a person</h2></div>
        <form id="team-add" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;align-items:end">
          <label>Email<input name="email" type="email" required placeholder="name@example.com"></label>
          <label>Name<input name="name" placeholder="Their name"></label>
          <label>Role<select name="role">${roles.map(r => `<option value="${esc(r.id)}" ${r.id === 'support' ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
          <div class="toolbar"><button class="btn btn-primary" type="submit">Add</button></div></form>
        <p class="small dim">They then open this console, choose <b>First time? Create your admin login</b>, and sign up with that email.</p></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Team (${rows.length})</h2></div><div class="table-wrap"><table id="team-table">
        <thead><tr><th>Person</th><th>Role</th><th class="r">Tickets solved</th><th class="r">Replies</th><th class="r">Changes to users</th><th class="r">Logins</th><th>Last active</th><th></th></tr></thead><tbody>
        ${rows.map(t => { const e = t.email.toLowerCase(), s = stat(e), mine = e === me.email.toLowerCase(), locked = mine || (t.owner && !access.owner); return `<tr data-email="${esc(e)}"><td><b>${esc(t.name || '')}</b><div class="small dim mono">${esc(t.email)}</div>${t.builtinOwner ? '' : `<div class="small dim">added ${t.added_at ? fmtTime(t.added_at) : ''}${t.added_by ? ' by ' + esc(t.added_by) : ''}</div>`}</td>
          <td>${t.owner ? '<span class="pill ok">owner</span> ' : ''}${t.builtinOwner || locked ? `<span class="pill">${esc(roleName(t.role))}</span>` : `<select class="role-sel" aria-label="Role">${roles.map(r => `<option value="${esc(r.id)}" ${t.role === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`}${t.active === false ? ' <span class="pill bad">paused</span>' : ''}</td>
          <td class="r num">${s.solved}</td><td class="r num">${s.replies}</td><td class="r num">${s.changes}</td><td class="r num">${s.logins}</td>
          <td class="small">${s.last ? ago(s.last) : '—'}</td>
          <td>${t.builtinOwner || locked ? '' : `<span style="white-space:nowrap"><button class="btn btn-sm" data-pause-member type="button">${t.active === false ? 'Resume' : 'Pause'}</button> <button class="btn btn-sm btn-danger" data-remove type="button">Remove</button></span>`}</td></tr>`; }).join('')}
        </tbody></table></div></section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Team activity</h2>${can('log') ? '<a class="small" href="#/audit">Full admin log →</a>' : ''}</div>
        ${teamActs.length ? `<ul class="feed">${teamActs.map(a => `<li><span class="small dim">${fmtTime(a.at)}</span> <b>${esc(a.admin_email)}</b> ${esc(label(a))} ${a.user_email ? '<span class="mono">' + esc(a.user_email) + '</span>' : ''}${(a.detail || {}).role ? ' as <b>' + esc(roleName(a.detail.role)) + '</b>' : ''}${(a.detail || {}).name && /^role\./.test(a.action) ? ' <b>' + esc(a.detail.name) + '</b>' : ''}${a.detail && a.detail.subject ? ' · ' + esc(a.detail.subject) : ''}</li>`).join('')}</ul>` : '<p class="empty">Nothing yet.</p>'}</section>`;

    const fail = (what, error) => { toast(`${what}: ${error.message}`, true); log(`${what}: ${error.message}`, 'err'); };
    const f = $('team-add');
    if (f) f.addEventListener('submit', async e => {
      e.preventDefault(); const email = f.email.value.trim().toLowerCase(), role = f.role.value;
      if (rows.some(r => r.email.toLowerCase() === email)) { toast('That person is already on the team.', true); return; }
      const row = { email, name: f.name.value.trim(), role, active: true, added_by: me.email, added_at: new Date().toISOString() };
      const { error } = await sb.from('momentum_admins').insert(row);
      if (error) return fail('Could not add', error);
      await teamLog('team.added', email, { role, name: row.name }); log(`team · added ${email} as ${roleName(role)}`, 'ok'); toast(`Added ${email} as ${roleName(role)}.`);
      await load(true); teamPage();
    });
    main.querySelectorAll('tr[data-email]').forEach(tr => {
      const email = tr.dataset.email, sel = tr.querySelector('.role-sel'), t = team.find(x => x.email.toLowerCase() === email);
      if (sel && t) sel.addEventListener('change', async () => {
        if (!confirm(`Give ${email} the role "${roleName(sel.value)}"?`)) { sel.value = t.role; return; }
        const { error } = await sb.from('momentum_admins').update({ role: sel.value }).eq('email', t.email);
        if (error) { sel.value = t.role; return fail('Not changed', error); }
        await teamLog('team.role', email, { role: sel.value, was: t.role }); log(`team · ${email} is now ${roleName(sel.value)}`, 'ok'); toast('Role changed. It applies the next time they load the console.'); await load(true); teamPage();
      });
      const pb = tr.querySelector('[data-pause-member]'); if (pb && t) pb.addEventListener('click', async () => {
        const active = t.active === false;
        const { error } = await sb.from('momentum_admins').update({ active }).eq('email', t.email);
        if (error) return fail('Not changed', error);
        await teamLog(active ? 'team.resumed' : 'team.paused', email, { role: t.role }); log(`team · ${active ? 'resumed' : 'paused'} ${email}`, 'ok'); await load(true); teamPage();
      });
      const rb = tr.querySelector('[data-remove]'); if (rb && t) rb.addEventListener('click', async () => {
        if (!confirm(`Remove ${email} from the team? They lose access straight away.`)) return;
        const { error } = await sb.from('momentum_admins').delete().eq('email', t.email);
        if (error) return fail('Not removed', error);
        await teamLog('team.removed', email, { role: t.role }); log(`team · removed ${email}`, 'ok'); toast('Removed.'); await load(true); teamPage();
      });
    });
    const nb = $('role-new'); if (nb) nb.addEventListener('click', () => roleEditor(null));
    main.querySelectorAll('[data-role-edit]').forEach(b => b.addEventListener('click', () => roleEditor(roles.find(r => r.id === b.dataset.roleEdit), false)));
    main.querySelectorAll('[data-role-copy]').forEach(b => b.addEventListener('click', () => roleEditor(roles.find(r => r.id === b.dataset.roleCopy), true)));
    main.querySelectorAll('[data-role-del]').forEach(b => b.addEventListener('click', async () => {
      const r = roles.find(x => x.id === b.dataset.roleDel);
      if (!confirm(`Delete the role "${r.name}"?`)) return;
      const { error } = await sb.from('momentum_roles').delete().eq('id', r.id);
      if (error) return fail('Not deleted', error);
      await teamLog('role.deleted', null, { name: r.name }); log(`roles · deleted ${r.name}`, 'ok'); await load(true); teamPage();
    }));
    enforce();
  }

  /** Make or change a role: pick No access / View / Edit for each area (never more than you have). */
  function roleEditor(base, copy) {
    const editing = base && !copy;
    const name = base ? (copy ? base.name + ' (copy)' : base.name) : '';
    const mine = a => access.owner ? 2 : ((access.perms || {})[a] | 0);
    const grid = AREAS.map(([a, l, hint]) => { const cur = Math.min(base ? ((base.perms || {})[a] | 0) : 0, mine(a)); return `<div class="perm-row"><div><b>${esc(l)}</b><span class="small dim">${esc(hint)}</span></div><div class="seg" role="radiogroup" aria-label="${esc(l)}">${[[0, 'No access'], [1, 'View'], [2, 'Edit']].map(([n, t]) => `<label class="seg-opt${n > mine(a) ? ' off' : ''}"><input type="radio" name="p-${a}" value="${n}" ${n === cur ? 'checked' : ''} ${n > mine(a) ? 'disabled' : ''}><span>${t}</span></label>`).join('')}</div></div>`; }).join('');
    modal(editing ? 'Edit role' : 'New role', `<label>Role name<input name="rname" maxlength="40" value="${esc(name)}" placeholder="e.g. Support lead" required></label>
      <div class="perm-grid">${grid}</div>
      <p class="small dim">Greyed-out choices are more than your own access. Editing users includes their health data, so it needs Health at least on View.</p>`,
      async v => {
        const rname = v('rname').trim(); if (!rname) return 'Give the role a name.';
        const perms = Object.fromEntries(AREAS.map(([a]) => [a, +((document.querySelector(`.modal input[name="p-${a}"]:checked`) || {}).value || 0)]));
        if (perms.users === 2 && !perms.health) return 'Editing users needs Health on at least View.';
        if (!Object.values(perms).some(Boolean)) return 'Give the role access to at least one area.';
        const id = editing ? base.id : rname.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) + '-' + Date.now().toString(36).slice(-4);
        const { error } = editing ? await sb.from('momentum_roles').update({ name: rname, perms }).eq('id', id) : await sb.from('momentum_roles').insert({ id, name: rname, perms, created_by: me.email });
        if (error) return error.message;
        await teamLog(editing ? 'role.changed' : 'role.created', null, { name: rname, perms });
        log(`roles · ${editing ? 'changed' : 'created'} ${rname}: ${AREAS.map(([a]) => a + '=' + ['none', 'view', 'edit'][perms[a]]).join(' ')}`, 'ok');
        toast(`Role "${rname}" saved.`); await load(true); teamPage();
      }, editing ? 'Save role' : 'Create role');
  }

  /* ---------------- approvals: a second person signs off risky actions ---------------- */
  function approvalsPage() {
    const main = $('main'), pending = approvals.filter(a => a.status === 'pending'), done = approvals.filter(a => a.status !== 'pending').slice(0, 30);
    const what = a => a.kind === 'points' ? `${a.payload.pts > 0 ? '+' : ''}${(a.payload.pts | 0).toLocaleString('en-IN')} points · ${esc(a.payload.reason || '')}` : a.kind === 'delete' ? 'Delete all their app data' : `Mark ${(a.payload.ids || []).length} payout(s) as paid${a.payload.total ? ' · ₹' + a.payload.total : ''}`;
    const canDo = a => a.requested_by.toLowerCase() !== me.email.toLowerCase() && can(a.kind === 'delete' ? 'users' : 'points', 2);
    main.innerHTML = `<div class="crumbs">~/approvals</div><h1>Approvals</h1>
      <p class="muted">Big point changes (over 1,000), deleting someone's data, and payouts need a second person. You can't approve your own request. Owners can act directly.</p>
      <section class="card" style="margin-top:12px"><div class="card-head"><h2>Waiting (${pending.length})</h2></div>
        ${pending.length ? `<div class="table-wrap"><table><tbody>${pending.map(a => `<tr data-ap="${a.id}"><td class="small">${fmtTime(a.requested_at)}</td><td><span class="pill warn">${esc(a.kind)}</span></td><td class="mono small">${esc(a.user_email || '—')}</td><td>${what(a)}</td><td class="small">asked by <b>${esc(a.requested_by)}</b></td>
          <td style="white-space:nowrap">${canDo(a) ? '<button class="btn btn-sm btn-primary" data-ok type="button">Approve</button> <button class="btn btn-sm" data-no type="button">Reject</button>' : '<span class="small dim">' + (a.requested_by.toLowerCase() === me.email.toLowerCase() ? 'waiting for someone else' : 'needs edit access') + '</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing waiting. 🎉</p>'}</section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Recently decided</h2></div>
        ${done.length ? `<div class="table-wrap"><table><tbody>${done.map(a => `<tr><td class="small">${fmtTime(a.decided_at)}</td><td><span class="pill ${a.status === 'approved' ? 'ok' : 'bad'}">${esc(a.status)}</span></td><td class="mono small">${esc(a.user_email || '—')}</td><td>${what(a)}</td><td class="small">asked by ${esc(a.requested_by)} · ${esc(a.status)} by <b>${esc(a.decided_by || '')}</b>${a.note ? ' · ' + esc(a.note) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing yet.</p>'}</section>`;
    main.querySelectorAll('tr[data-ap]').forEach(tr => {
      const a = approvals.find(x => String(x.id) === tr.dataset.ap);
      const decide = async ok => {
        const note = ok ? null : (prompt('Why are you rejecting it? (optional)') || null);
        const { data, error } = await sb.rpc('momentum_decide', { p_id: a.id, p_ok: ok, p_note: note });
        if (error || data !== 'ok') { toast((error && error.message) || data, true); return; }
        log(`approval #${a.id} ${ok ? 'approved' : 'rejected'} (${a.kind} for ${a.user_email || '—'})`, 'ok'); toast(ok ? 'Approved and done.' : 'Rejected.');
        await load(true); approvalsPage();
      };
      const y = tr.querySelector('[data-ok]'), n = tr.querySelector('[data-no]');
      if (y) y.addEventListener('click', () => { if (confirm(`Approve: ${a.kind} for ${a.user_email || 'payouts'}?`)) decide(true); });
      if (n) n.addEventListener('click', () => decide(false));
    });
  }
  /* ---------------- settings: seasonal events ---------------- */
  /* Festivals the app can celebrate. day: the festival day (month, date) when it's fixed; Diwali and
     Holi move every year, so their dates are suggestions to check. */
  const FESTIVALS = {
    christmas: { name: 'Christmas', emoji: '🎄', day: [12, 25], len: 8, fx: 'snowfall', what: 'snow, red and green, a Santa hat on the logo, Christmas sweaters and Santa hats',
      greet: ['Merry Christmas from MOMENTUM 🎄', 'Thank you for every small step this year. Open the app for today\'s Christmas gift! 🎁'] },
    diwali: { name: 'Diwali', emoji: '🪔', guess: { 2026: '2026-11-08', 2027: '2027-10-29', 2028: '2028-10-17' }, len: 5, fx: 'rising golden sparkles', what: 'saffron and gold, diyas, a Diwali kurta and marigold garlands',
      greet: ['Happy Diwali from MOMENTUM 🪔', 'May your home and your days be full of light. Open the app for today\'s Diwali gift! ✨'] },
    holi: { name: 'Holi', emoji: '🎨', guess: { 2027: '2027-03-22', 2028: '2028-03-11' }, len: 3, fx: 'drifting colour puffs', what: 'bright colours, a splash tee and colour on MOMO',
      greet: ['Happy Holi from MOMENTUM 🎨', 'Add a splash of colour to today. Open the app for today\'s Holi gift! 🌈'] },
    newyear: { name: 'New Year', emoji: '🎉', day: [1, 1], len: 3, fx: 'falling confetti', what: 'purple and gold, party hats and bow ties',
      greet: ['Happy New Year from MOMENTUM 🎉', 'New year, tiny steps. Open the app for today\'s New Year gift! 🥳'] },
    halloween: { name: 'Halloween', emoji: '🎃', day: [10, 31], len: 2, fx: 'falling leaves and bats', what: 'pumpkin orange, witch hats and pumpkin tees',
      greet: ['Happy Halloween from MOMENTUM 🎃', 'No tricks, just treats: open the app for today\'s Halloween gift! 🦇'] },
    sankranti: { name: 'Makar Sankranti', emoji: '🪁', day: [1, 14], len: 3, fx: 'kites floating up', what: 'sunny yellow and sky blue, kites, a kite kurta and marigold garlands',
      greet: ['Happy Makar Sankranti from MOMENTUM 🪁', 'Fly high this season! Open the app for today\'s Sankranti gift! 🌞'] }
  };
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  /** The next festival day (and a sensible end date) for a festival. */
  function festDates(id) {
    const f = FESTIVALS[id]; if (!f) return { day: '', ends: '' };
    const now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let day = null;
    if (f.day) { day = new Date(now.getFullYear(), f.day[0] - 1, f.day[1]); if (day < today) day.setFullYear(now.getFullYear() + 1); }
    else { const k = Object.keys(f.guess).find(y => new Date(f.guess[y] + 'T00:00') >= today); if (k) { const [y, m, d] = f.guess[k].split('-').map(Number); day = new Date(y, m - 1, d); } }
    if (!day) return { day: '', ends: '' };
    const ends = new Date(day); ends.setDate(ends.getDate() + f.len);
    return { day: iso(day), ends: iso(ends) };
  }
  async function saveSeason(patch) {
    const row = Object.assign({ id: 1, season: null, season_ends: null, snow: true }, appSettings || {}, patch, { updated_at: new Date().toISOString(), updated_by: me.email });
    const { error } = await sb.from('momentum_settings').upsert(row, { onConflict: 'id' });
    if (error) { log('settings not saved: ' + error.message, 'err'); toast('Could not save. Run the Setup SQL first.', true); return false; }
    appSettings = row;
    await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: null, user_email: '(everyone)', action: 'settings.season', detail: { season: row.season, day: row.season_day, ends: row.season_ends, effects: row.snow } });
    log(`festival · ${row.season || 'off'}${row.season_day ? ' on ' + row.season_day : ''}${row.season_ends ? ' until ' + row.season_ends : ''}`, 'ok');
    const f = FESTIVALS[row.season];
    toast(f ? `${f.emoji} ${f.name} is on for everyone. Apps update when they next open.` : 'Festival mode turned off.');
    if (route[0] === 'settings') settingsPage();
    return true;
  }
  function settingsPage() {
    const st = appSettings || {}, on = !!FESTIVALS[st.season];
    $('main').innerHTML = `<div class="crumbs">~/settings</div><h1>Settings</h1><p class="muted">Changes here reach everyone's app the next time it opens (or comes back to the front).</p>
      ${appSettings === null ? '<p class="empty">The settings table isn\'t set up yet. Run the SQL on <a href="#/setup">Setup</a>.</p>' : ''}
      <section class="card season ${on ? 'on' : ''}" style="margin-top:12px"><div class="card-head"><h2>🎉 Festival mode</h2><span class="pill ${on ? 'ok' : ''}">${on ? esc(FESTIVALS[st.season].emoji + ' ' + FESTIVALS[st.season].name + ' is on') : 'off'}</span></div>
        <p class="muted">Turns the whole app festive for everyone: the festival's colours, lights along the top, a mark on the logo, a gentle moving effect, a festival card on Today with a countdown and a small daily gift (5–20 points, once a day), and free festival outfits for people and MOMO. People can switch the effects off for themselves.</p>
        <div class="fest-picks">${Object.entries(FESTIVALS).map(([id, f]) => `<button type="button" class="fest-pick${st.season === id ? ' on' : ''}" data-fest="${id}"><span class="fp-emoji" aria-hidden="true">${f.emoji}</span><b>${esc(f.name)}</b><span class="small dim">${esc(f.fx)}</span></button>`).join('')}</div>
        <form id="season-form" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:12px">
          <label>Festival<select name="season"><option value="">Off</option>${Object.entries(FESTIVALS).map(([id, f]) => `<option value="${id}" ${st.season === id ? 'selected' : ''}>${f.emoji} ${esc(f.name)}</option>`).join('')}</select></label>
          <label>Festival day <span class="small dim" id="day-hint"></span><input type="date" name="day" value="${esc(st.season_day || '')}"></label>
          <label>Ends after<input type="date" name="ends" value="${esc(st.season_ends || '')}"></label>
          <label class="row-check"><input type="checkbox" name="snow" ${st.snow !== false ? 'checked' : ''}> Moving effect (<span id="fx-name">${esc((FESTIVALS[st.season] || FESTIVALS.christmas).fx)}</span>)</label>
          <div class="toolbar"><button class="btn btn-primary" type="submit">Save</button><a class="btn" id="fest-preview" href="../momentum/?season=${esc(st.season || 'christmas')}#today" target="_blank" rel="noopener">Preview in the app</a></div>
        </form>
        <p class="small dim" id="fest-what"></p>
        <div class="toolbar" style="margin-top:10px"><button class="btn" id="xmas-greet" type="button">📣 Send a greeting (banner + phones)</button></div>
        ${st.updated_at ? `<p class="small dim">Last changed ${fmtTime(st.updated_at)} by ${esc(st.updated_by || '')}</p>` : ''}</section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>💰 Points rules</h2></div>
        <p class="muted">The database enforces these for everyone. The payout cap keeps MOMENTUM profitable: a person can never claim rewards worth more than this share of their plan's price in a month (right now Basic ₹${Math.floor(299 * ((st.payout_pct || 50) / 100))} and Plus ₹${Math.floor(399 * ((st.payout_pct || 50) / 100))}).</p>
        <form id="rules-form" class="grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:10px">
          <label>Monthly payout cap (% of plan price)<input type="number" name="pct" min="0" max="100" value="${st.payout_pct == null ? 50 : st.payout_pct}"></label>
          <label>Most points a day<input type="number" name="max" min="0" max="5000" value="${st.daily_max == null ? 400 : st.daily_max}"></label>
          <label>Random photo spot checks (% of tasks)<input type="number" name="spot" min="0" max="100" value="${st.spot_check_pct == null ? 7 : st.spot_check_pct}"></label>
          <div class="toolbar"><button class="btn btn-primary" type="submit">Save rules</button></div></form></section>`;
    $('rules-form').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, n = (x, lo, hi) => Math.max(lo, Math.min(hi, parseInt(x, 10) || 0));
      const patch = { payout_pct: n(f.pct.value, 0, 100), daily_max: n(f.max.value, 0, 5000), spot_check_pct: n(f.spot.value, 0, 100) };
      const row = Object.assign({ id: 1, season: null, season_ends: null, snow: true }, appSettings || {}, patch, { updated_at: new Date().toISOString(), updated_by: me.email });
      const { error } = await sb.from('momentum_settings').upsert(row, { onConflict: 'id' });
      if (error) { toast('Could not save: ' + error.message, true); return; }
      appSettings = row;
      await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: null, user_email: '(everyone)', action: 'settings.points', detail: patch });
      log(`points rules · cap ${patch.payout_pct}% · ${patch.daily_max}/day · spot checks ${patch.spot_check_pct}%`, 'ok'); toast('Points rules saved.'); settingsPage();
    });
    const form = $('season-form');
    // picking a festival fills in its next date and a sensible end, and updates the preview
    const pick = (id, fill) => {
      form.season.value = id || '';
      const f = FESTIVALS[id];
      document.querySelectorAll('.fest-pick').forEach(b => b.classList.toggle('on', b.dataset.fest === id));
      if (f && fill) { const d = festDates(id); form.day.value = d.day; form.ends.value = d.ends; }
      $('day-hint').textContent = f && f.guess ? '(moves every year: please check)' : '';
      $('fx-name').textContent = (f || FESTIVALS.christmas).fx;
      $('fest-preview').href = `../momentum/?season=${id || 'christmas'}#today`;
      $('fest-what').textContent = f ? `${f.name}: ${f.what}.` : 'Festival mode is off.';
    };
    document.querySelectorAll('.fest-pick').forEach(b => b.addEventListener('click', () => pick(b.dataset.fest, true)));
    form.season.addEventListener('change', () => pick(form.season.value, true));
    pick(st.season || '', !st.season_day && !!st.season);
    form.addEventListener('submit', e => { e.preventDefault(); const id = form.season.value || null; saveSeason({ season: id, season_day: id ? form.day.value || null : null, season_ends: id ? form.ends.value || null : null, snow: form.snow.checked }); });
    $('xmas-greet').addEventListener('click', async () => {
      const f = FESTIVALS[form.season.value] || FESTIVALS[st.season];
      if (!f) { toast('Pick a festival first.', true); return; }
      if (!confirm(`Send "${f.greet[0]}" to everyone, as a banner and a phone notification?`)) return;
      await sendNews({ title: f.greet[0], body: f.greet[1], audience: 'all', push: true });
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
      ${verifiedCard(u)}
      <section class="card"><div class="card-head"><h2>Recent points</h2></div>${histTable((d.history || []).slice(0, 8))}</section>
      <section class="card"><div class="card-head"><h2>Today</h2></div>${todayList(d)}</section>
      <section class="card"><div class="card-head"><h2>Account</h2></div><table><tbody>
        <tr><td class="dim">Plan since</td><td>${esc((d.plan || {}).since || '—')}</td></tr><tr><td class="dim">Renews</td><td>${esc((d.plan || {}).renews || '—')}</td></tr>
        <tr><td class="dim">Language</td><td>${esc((d.settings || {}).language || 'en')}</td></tr><tr><td class="dim">Example data</td><td>${d.sample ? '<span class="pill warn">still on</span>' : 'cleared'}</td></tr>
        <tr><td class="dim">Set-up done</td><td>${d.onboarded ? 'yes' : 'no'}</td></tr><tr><td class="dim">Last sync</td><td>${fmtTime(u.updated_at)}</td></tr><tr><td class="dim">Admin edits</td><td class="num">${u.admin_rev | 0}</td></tr></tbody></table></section></div>`;
  }
  /* ---------------- verified points & red flags ---------------- */
  const IST = s => new Date(new Date(s).getTime() + 330 * 60000);
  const ledgerOf = id => (ledger || []).filter(r => r.user_id === id);
  function verified(id) {
    const L = ledgerOf(id), month = today().slice(0, 7);
    return {
      balance: L.filter(r => r.status === 'ok').reduce((a, r) => a + r.pts, 0),
      held: L.filter(r => r.status === 'held').length,
      paidMonth: L.filter(r => r.status === 'ok' && r.kind === 'redeem' && (r.at || '').slice(0, 7) === month).reduce((a, r) => a + Number(r.value_inr || 0), 0),
      photos: L.filter(r => r.verified === 'photo').length, carer: L.filter(r => r.verified === 'caregiver').length, timers: L.filter(r => r.verified === 'timer').length
    };
  }
  /** Reasons to look closer at someone. Each is a signal, not proof: check before acting. */
  function flagsOf(u) {
    if (!ledger) return [];
    const L = ledgerOf(u.id), out = [], v = verified(u.id), week = Date.now() - 7 * 864e5;
    if ((u.points | 0) > v.balance + 100) out.push(['tamper', `App shows ${((u.points | 0) - v.balance).toLocaleString('en-IN')} more points than verified`]);
    const byDay = {};
    L.filter(r => r.kind === 'task' && r.status !== 'void').forEach(r => { (byDay[r.day] = byDay[r.day] || []).push(new Date(r.at).getTime()); });
    const fast = Object.values(byDay).filter(ts => { ts.sort((a, b) => a - b); for (let i = 0; i + 4 < ts.length; i++) if (ts[i + 4] - ts[i] < 120000) return true; return false; }).length;
    if (fast) out.push(['fast', `Ticked 5+ tasks within 2 minutes on ${fast} day${fast > 1 ? 's' : ''}`]);
    const night = L.filter(r => ['task', 'dose'].includes(r.kind) && r.status !== 'void' && Date.now() - new Date(r.at) < 14 * 864e5 && IST(r.at).getUTCHours() >= 1 && IST(r.at).getUTCHours() < 5).length;
    if (night >= 3) out.push(['night', `${night} items ticked between 1 and 5 am (last 14 days)`]);
    const mins = {};
    L.filter(r => r.kind === 'task' && r.status !== 'void').forEach(r => { const k = IST(r.at).toISOString().slice(11, 16); (mins[k] = mins[k] || new Set()).add(r.day); });
    const same = Object.entries(mins).find(([, s]) => s.size >= 5);
    if (same) out.push(['robot', `Ticks tasks at exactly ${same[0]} on ${same[1].size} different days`]);
    const rj = rejects.filter(r => r.user_id === u.id && new Date(r.at) > week).length;
    if (rj >= 5) out.push(['rejects', `${rj} blocked point attempts this week`]);
    const voids = L.filter(r => r.status === 'void' && new Date(r.at) > week).length;
    if (voids >= 10) out.push(['undo', `${voids} tick-and-undo cycles this week`]);
    const expired = L.filter(r => r.status === 'held' && Date.now() - new Date(r.at) > 48 * 3600e3).length;
    if (expired >= 2) out.push(['photos', `Skipped ${expired} spot-check photos`]);
    const noStock = Object.entries(D(u).log || {}).filter(([k]) => k >= daysAgo(30)).reduce((a, [, l]) => a + Object.keys(l.noStock || {}).length, 0);
    if (noStock >= 3) out.push(['refill', `${noStock} doses logged with 0 pills left (last 30 days)`]);
    const firstClaim = L.filter(r => r.kind === 'redeem').map(r => new Date(r.at)).sort((a, b) => a - b)[0];
    if (firstClaim && u.created_at && firstClaim - new Date(u.created_at) < 7 * 864e5) out.push(['new', 'Claimed a reward in their first week']);
    const upis = L.filter(r => r.kind === 'redeem' && r.meta && r.meta.upi).map(r => r.meta.upi.toLowerCase());
    const shared = [...new Set(upis)].filter(x => (ledger || []).some(r => r.kind === 'redeem' && r.user_id !== u.id && r.meta && (r.meta.upi || '').toLowerCase() === x));
    if (shared.length) out.push(['upi', `UPI ID used by another account too: ${shared.join(', ')}`]);
    return out;
  }
  function verifiedCard(u) {
    if (!ledger) return '<section class="card"><div class="card-head"><h2>Verified points</h2></div><p class="empty">Run the Setup SQL to switch on verified points.</p></section>';
    const v = verified(u.id), f = flagsOf(u);
    return `<section class="card"><div class="card-head"><h2>Verified points</h2>${f.length ? `<span class="pill warn">${f.length} flag${f.length > 1 ? 's' : ''}</span>` : '<span class="pill ok">no flags</span>'}</div><table><tbody>
      <tr><td class="dim">Verified balance</td><td class="num"><b>${v.balance.toLocaleString('en-IN')}</b></td></tr>
      <tr><td class="dim">The app shows</td><td class="num">${(u.points | 0).toLocaleString('en-IN')}</td></tr>
      <tr><td class="dim">Rewards this month</td><td class="num">₹${v.paidMonth.toLocaleString('en-IN')}</td></tr>
      <tr><td class="dim">Proof</td><td>${v.photos} photos · ${v.carer} caregiver · ${v.timers} timers${v.held ? ` · ${v.held} waiting` : ''}</td></tr></tbody></table>
      ${f.length ? `<ul class="flags">${f.map(([, t]) => `<li>⚠️ ${esc(t)}</li>`).join('')}</ul>` : ''}</section>`;
  }
  async function voidRow(r, why) {
    const { error } = await sb.from('momentum_points').update({ status: 'void', meta: Object.assign({}, r.meta, { voided_by: me.email, why }) }).eq('id', r.id);
    if (error) { toast('Not changed: ' + error.message, true); return false; }
    r.status = 'void';
    const u = allUsers.find(x => x.id === r.user_id);
    await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: r.user_id, user_email: u ? u.email : null, action: 'points.void', detail: { ref: r.ref, label: r.label, pts: r.pts, why } });
    log(`points · removed ${r.pts} (${r.label}) from ${u ? u.email : r.user_id}: ${why}`, 'ok');
    return true;
  }
  async function safetyPage() {
    const main = $('main');
    if (ledger === null) { main.innerHTML = '<div class="crumbs">~/safety</div><h1>Points safety</h1><p class="empty">Verified points aren\'t switched on yet. Run the SQL on <a href="#/setup">Setup</a>.</p>'; return; }
    const month = today().slice(0, 7), real = allUsers.filter(u => !u.isTest || showTest);
    const revenue = real.reduce((a, u) => a + (u.plan === 'plus' ? 399 : 299), 0);
    const payouts = ledger.filter(r => r.kind === 'redeem' && r.status === 'ok' && (r.at || '').slice(0, 7) === month);
    const paid = payouts.reduce((a, r) => a + Number(r.value_inr || 0), 0), pct = (appSettings || {}).payout_pct || 50;
    const flagged = real.map(u => ({ u, f: flagsOf(u) })).filter(x => x.f.length).sort((a, b) => b.f.length - a.f.length);
    const proofs = ledger.filter(r => r.proof && r.status !== 'void' && Date.now() - new Date(r.at) < 7 * 864e5).slice(0, 40);
    const em = id => { const u = allUsers.find(x => x.id === id); return u ? u.email : id; };
    main.innerHTML = `<div class="crumbs">~/safety</div><h1>Points safety</h1>
      <p class="muted">The database decides every point and checks schedules, daily limits and proof. Money only leaves through the payout list below, and never more than ${pct}% of a plan's price per person per month.</p>
      <div class="kpis" style="margin-top:12px">
        <div class="kpi"><span class="dim small">Plan revenue (this month, if all paid)</span><b class="num">₹${revenue.toLocaleString('en-IN')}</b></div>
        <div class="kpi"><span class="dim small">Rewards claimed this month</span><b class="num">₹${paid.toLocaleString('en-IN')}</b></div>
        <div class="kpi"><span class="dim small">Kept</span><b class="num">${revenue ? Math.round((1 - paid / revenue) * 100) : 100}%</b></div>
        <div class="kpi"><span class="dim small">People flagged</span><b class="num">${flagged.length}</b></div></div>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Red flags</h2><span class="dim small">signals, not proof: look before acting</span></div>
        ${flagged.length ? `<div class="table-wrap"><table><tbody>${flagged.map(({ u, f }) => `<tr class="click" data-u="${u.id}"><td><b>${esc(nameOf(u))}</b><div class="small dim mono">${esc(u.email || '')}</div></td><td><ul class="flags">${f.map(([, t]) => `<li>${esc(t)}</li>`).join('')}</ul></td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nobody flagged. 🎉</p>'}</section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Photo proof (last 7 days)</h2></div>
        ${proofs.length ? `<div class="proofs">${proofs.map(r => `<figure data-id="${r.id}"><div class="ph" data-path="${esc(r.proof)}">…</div><figcaption><b>${esc(r.label)}</b><span class="small dim">${esc(em(r.user_id))} · ${fmtTime(r.at)} · +${r.pts}</span><button class="btn btn-sm btn-danger" type="button" data-void="${r.id}">Not real: remove points</button></figcaption></figure>`).join('')}</div>` : '<p class="empty">No photos yet.</p>'}</section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Payouts to send (this month)</h2><span class="dim small">only these were checked by the server</span></div>
        ${payouts.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Person</th><th>Reward</th><th class="r">Value</th><th>UPI</th><th>Paid</th></tr></thead><tbody>${payouts.map(r => { const asked = approvals.some(a => a.kind === 'payout' && a.status === 'pending' && (a.payload.ids || []).includes(r.id)); return `<tr><td class="small">${fmtTime(r.at)}</td><td class="mono small">${esc(em(r.user_id))}</td><td>${esc(r.label)}</td><td class="r num">₹${Number(r.value_inr || 0)}</td><td class="mono small">${esc((r.meta || {}).upi || 'coupon')}</td><td>${r.paid_at ? `<span class="pill ok">paid</span> <span class="small dim">${fmtTime(r.paid_at)}${r.paid_by ? ' · ' + esc(r.paid_by) : ''}</span>` : asked ? '<span class="pill warn">waiting for approval</span>' : `<button class="btn btn-sm" data-pay="${r.id}" type="button">Mark paid</button>`}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="empty">No rewards claimed this month.</p>'}</section>
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Blocked attempts</h2><span class="dim small">latest 30</span></div>
        ${rejects.length ? `<div class="table-wrap"><table><tbody>${rejects.slice(0, 30).map(r => `<tr><td class="small">${fmtTime(r.at)}</td><td class="mono small">${esc(em(r.user_id))}</td><td class="small">${esc(r.kind || '')}</td><td>${esc(r.reason)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">None.</p>'}</section>`;
    main.querySelectorAll('tr[data-u]').forEach(tr => tr.addEventListener('click', () => { location.hash = '#/user/' + tr.dataset.u; }));
    main.querySelectorAll('.ph[data-path]').forEach(async el => {
      const { data } = await sb.storage.from('momentum-proof').createSignedUrl(el.dataset.path, 600);
      el.innerHTML = data ? `<img alt="Proof photo" src="${esc(data.signedUrl)}">` : '<span class="dim small">photo gone</span>';
    });
    main.querySelectorAll('[data-pay]').forEach(b => b.addEventListener('click', async () => {
      const r = ledger.find(x => String(x.id) === b.dataset.pay); if (!r) return;
      if (!access.owner) { await askApproval('payout', allUsers.find(x => x.id === r.user_id) || { id: r.user_id, email: em(r.user_id) }, { ids: [r.id], total: Number(r.value_inr || 0), reward: r.label }, `payout ₹${r.value_inr} to ${em(r.user_id)}`); return safetyPage(); }
      if (!confirm(`Mark ₹${r.value_inr} (${r.label}) as paid?`)) return;
      const now = new Date().toISOString();
      const { error } = await sb.from('momentum_points').update({ paid_at: now, paid_by: me.email }).eq('id', r.id);
      if (error) { toast(error.message, true); return; }
      r.paid_at = now; r.paid_by = me.email;
      await sb.from('momentum_admin_log').insert({ admin_email: me.email, user_id: r.user_id, user_email: em(r.user_id), action: 'payout.paid', detail: { reward: r.label, inr: r.value_inr } });
      log(`payout · ₹${r.value_inr} to ${em(r.user_id)} marked paid`, 'ok'); safetyPage();
    }));
    main.querySelectorAll('[data-void]').forEach(b => b.addEventListener('click', async () => {
      const r = ledger.find(x => String(x.id) === b.dataset.void);
      if (!r || !confirm(`Remove ${r.pts} points for "${r.label}"? The person's app will update.`)) return;
      if (await voidRow(r, 'photo did not show it')) { toast('Points removed.'); safetyPage(); }
    }));
    enforce();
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
      return `<tr><td><b>${esc(m.name)}</b></td><td>${esc(m.dose || '')}</td><td class="mono">${esc((m.times || []).join(', '))}</td><td class="wrap dim">${esc(m.note || '')}</td><td class="num">${ok}/${t}</td><td>${m.paused ? '<span class="pill warn">paused</span>' : '<span class="pill ok">active</span>'}</td><td><button class="btn btn-sm" data-pause="${esc(m.id)}" type="button">${m.paused ? 'Resume' : 'Pause'}</button> <button class="btn btn-sm btn-danger" data-del-med="${esc(m.id)}" type="button">Remove</button></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="empty">No medicines.</p>'}<p class="muted small" style="margin:10px 0 0">Only the user (with their doctor) should change doses or times. Pause or remove here only if they ask support to.</p></section>`;
    el.querySelectorAll('[data-pause]').forEach(b => b.addEventListener('click', async () => { const m = ms.find(x => x.id === b.dataset.pause); await saveUser(u, x => { const y = x.meds.find(z => z.id === m.id); y.paused = !y.paused; }, m.paused ? 'med.resume' : 'med.pause', { medicine: m.name }); }));
    el.querySelectorAll('[data-del-med]').forEach(b => b.addEventListener('click', () => { const m = ms.find(x => x.id === b.dataset.del); modal('Remove medicine?', `<p class="muted">Remove <b>${esc(m.name)}</b> from this user's schedule? Do this only if the user asked.</p>`, async () => { await saveUser(u, x => { x.meds = x.meds.filter(z => z.id !== m.id); }, 'med.remove', { medicine: m.name }); }, 'Remove'); }));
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
  /* ---------- limited-time offers and referrals ---------- */
  function offerStatus(o) {
    const t = today();
    if (!o.active) return ['ended', 'bad'];
    if (o.ends_on && t > o.ends_on) return ['ended', 'bad'];
    if (o.starts_on && t < o.starts_on) return ['starts ' + o.starts_on, ''];
    if (o.stock != null && o.stock <= 0) return ['sold out', 'warn'];
    return ['live', 'ok'];
  }
  function offersPage() {
    const edit = can('points', 2), claimed = id => (ledger || []).filter(p => p.kind === 'redeem' && p.status !== 'void' && (p.meta || {}).reward === id).length;
    const email = id => { const u = allUsers.find(x => x.id === id); return u ? u.email : String(id).slice(0, 8) + '…'; };
    const active = id => new Set((ledger || []).filter(p => p.user_id === id && p.status === 'ok' && (p.kind === 'task' || p.kind === 'dose')).map(p => p.day)).size;
    const end = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), month = today().slice(0, 7);
    const paidMonth = (referrals || []).filter(r => r.rewarded_at && r.rewarded_at.slice(0, 7) === month).length;
    $('main').innerHTML = `<div class="crumbs">~/offers</div><h1>Offers &amp; invites</h1>
      <p class="muted">Limited-time offers show at the top of everyone's Rewards page with a countdown. Each person can claim each offer once, and it stops when it ends or runs out.</p>
      ${offers === null ? '<p class="empty">Offers need the latest Setup SQL. See <a href="#/setup">Setup</a>.</p>' : `
      <div class="grid" style="grid-template-columns:minmax(0,1fr);margin-top:12px">
        ${edit ? `<form class="card" id="offer-form" style="max-width:720px"><div class="card-head"><h2>New offer</h2></div><div class="grid" style="gap:10px">
          <label>What they get<input name="name" maxlength="60" required placeholder="e.g. Free dessert with any meal"></label>
          <label>Partner<input name="partner" maxlength="60" placeholder="e.g. Partner cafés"></label>
          <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px"><label>Type<select name="kind"><option value="food">Food &amp; dining</option><option value="shopping">Shopping &amp; fun</option><option value="cashback">Cashback</option></select></label>
          <label>Points<input name="pts" type="number" min="10" max="5000" required value="150"></label></div>
          <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px"><label>Value (₹)<input name="value" type="number" min="1" max="1000" required value="50"></label>
          <label>How many (empty = no limit)<input name="stock" type="number" min="1" max="100000" placeholder="e.g. 100"></label></div>
          <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px"><label>Starts<input name="starts" type="date" value="${today()}"></label><label>Ends<input name="ends" type="date" required value="${end}"></label></div>
          <label class="row-check"><input type="checkbox" name="plus"> Plus members only</label>
          <div class="toolbar"><button class="btn btn-primary" type="submit">Publish offer</button><span class="dim small">Value counts toward each person's monthly reward limit.</span></div></div></form>` : ''}
        <section class="card"><div class="card-head"><h2>Offers (${offers.length})</h2></div>${offers.length ? `<div class="table-wrap"><table><thead><tr><th>Offer</th><th>Points</th><th>Ends</th><th>Left</th><th>Claimed</th><th>Status</th><th></th></tr></thead><tbody>${offers.map(o => { const [st, cls] = offerStatus(o); return `<tr><td class="wrap"><b>${esc(o.name)}</b><div class="small dim">${esc(o.partner || '')}${o.plus_only ? ' · Plus only' : ''}</div></td><td class="num">${o.pts}<div class="small dim">₹${o.value_inr}</div></td><td class="small">${esc(o.ends_on || '—')}</td><td class="num">${o.stock == null ? '∞' : o.stock}</td><td class="num">${claimed(o.id)}</td><td><span class="pill ${cls}">${esc(st)}</span></td><td>${edit && st !== 'ended' ? `<button class="btn btn-sm" type="button" data-endoffer="${esc(o.id)}">End now</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="empty">No offers yet.</p>'}</section>
      </div>`}
      <section class="card" style="margin-top:14px"><div class="card-head"><h2>Invites</h2><span class="dim small">${referrals ? `${referrals.length} joined · ${paidMonth} paid this month` : ''}</span></div>
        <p class="muted small">When a friend joins with someone's code and is active on 5 days, the inviter gets 500 points (₹50) and the friend 200. At most 10 paid invites per person a month. If something looks wrong, void the points on the Points safety page.</p>
        ${referrals === null ? '<p class="empty">Invites need the latest Setup SQL. See <a href="#/setup">Setup</a>.</p>' : referrals.length ? `<div class="table-wrap"><table><thead><tr><th>Joined</th><th>Invited by</th><th>Friend</th><th>Code</th><th>Status</th></tr></thead><tbody>${referrals.map(r => `<tr><td class="small">${fmtTime(r.created_at)}</td><td class="mono small">${esc(email(r.referrer))}</td><td class="mono small">${esc(email(r.friend))}</td><td class="mono small">${esc(r.code)}</td><td>${r.rewarded_at ? `<span class="pill ok">paid ${fmtTime(r.rewarded_at)}</span>` : `<span class="pill">waiting · ${Math.min(5, active(r.friend))}/5 active days</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nobody has joined with a code yet.</p>'}</section>`;
    const f = $('offer-form');
    if (f) f.addEventListener('submit', async e => {
      e.preventDefault();
      const v = n => f[n].value.trim(), num = n => v(n) === '' ? null : Math.round(Number(v(n)));
      if (!v('name') || !(num('pts') > 0) || !(num('value') > 0) || !v('ends')) return toast('Fill in the name, points, value and end date.', true);
      if (v('starts') && v('ends') < v('starts')) return toast('The end date is before the start date.', true);
      const row = { id: 'offer-' + Date.now().toString(36), name: v('name'), partner: v('partner'), kind: v('kind'), pts: num('pts'), value_inr: num('value'), stock: num('stock'), starts_on: v('starts') || null, ends_on: v('ends'), plus_only: f.plus.checked, limited: true, active: true };
      const { error } = await sb.from('momentum_rewards').insert(row);
      if (error) return toast('Could not publish: ' + error.message, true);
      await sb.from('momentum_admin_log').insert({ admin_email: me.email, action: 'offer.created', detail: { id: row.id, name: row.name, pts: row.pts, value_inr: row.value_inr, ends_on: row.ends_on, stock: row.stock } });
      log(`offer published: ${row.name} (${row.pts} pts, ends ${row.ends_on})`, 'ok'); toast('Offer published. It shows in the app within a minute.');
      await load(true); offersPage();
    });
    document.querySelectorAll('[data-endoffer]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('End this offer now? People can no longer claim it.')) return;
      const { error } = await sb.from('momentum_rewards').update({ active: false }).eq('id', b.dataset.endoffer);
      if (error) return toast(error.message, true);
      await sb.from('momentum_admin_log').insert({ admin_email: me.email, action: 'offer.ended', detail: { id: b.dataset.endoffer } });
      log('offer ended: ' + b.dataset.endoffer, 'ok'); await load(true); offersPage();
    }));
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
        <tr><td>Verified points</td><td>${ledger !== null ? '<span class="pill ok">ready</span>' : '<span class="pill bad">run the SQL below</span>'}</td></tr>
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
-- admin team & custom roles, approvals, Christmas settings, support tickets, verified points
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
-- If an admin list already existed, keep everyone on it as a full admin and add the new columns.
alter table public.momentum_admins add column if not exists email text;
alter table public.momentum_admins add column if not exists name text not null default '';
alter table public.momentum_admins add column if not exists role text not null default 'admin';
alter table public.momentum_admins alter column role set default 'support';
alter table public.momentum_admins add column if not exists active boolean not null default true;
alter table public.momentum_admins add column if not exists added_by text;
alter table public.momentum_admins add column if not exists added_at timestamptz not null default now();
alter table public.momentum_admins enable row level security;
-- Keep whoever is admin today (the owner) as a built-in admin, then let the list add more.
-- If the old admin check simply read this list, roles from the list now decide instead
-- (otherwise a support agent added to the list would pass the old check as a full admin).
do $do$
declare def text;
begin
  if to_regprocedure('public.momentum_is_owner()') is null then
    def := coalesce(pg_get_functiondef(to_regprocedure('public.is_momentum_admin()')), '');
    if def = '' or position('momentum_admins' in def) > 0 then
      execute 'create function public.momentum_is_owner() returns boolean language sql stable as $x$ select false $x$';
    else
      execute replace(def, 'public.is_momentum_admin()', 'public.momentum_is_owner()');
    end if;
  elsif position('momentum_admins' in pg_get_functiondef('public.momentum_is_owner()'::regprocedure)) > 0 then
    execute 'create or replace function public.momentum_is_owner() returns boolean language sql stable as $x$ select false $x$';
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
alter table public.momentum_tickets add column if not exists rating smallint check (rating in (-1, 1));
alter table public.momentum_tickets add column if not exists rated_at timestamptz;
alter table public.momentum_tickets add column if not exists user_pushed_at timestamptz;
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
-- A closed (solved) chat stays closed: nobody can write in it or reopen it. People start a new chat instead.
create or replace function public.momentum_guard_closed_ticket() returns trigger
language plpgsql set search_path = public as $fn$
begin
  if tg_table_name = 'momentum_ticket_msgs' then
    if exists (select 1 from public.momentum_tickets t where t.id = new.ticket_id and t.status = 'closed') then
      raise exception 'This chat is closed. Start a new chat instead.'; end if;
  elsif old.status = 'closed' and new.status is distinct from 'closed' then
    raise exception 'This chat is closed and can''t be reopened. Start a new chat instead.';
  end if;
  return new;
end $fn$;
drop trigger if exists momentum_guard_closed_msgs on public.momentum_ticket_msgs;
create trigger momentum_guard_closed_msgs before insert on public.momentum_ticket_msgs for each row execute function public.momentum_guard_closed_ticket();
drop trigger if exists momentum_guard_closed_tickets on public.momentum_tickets;
create trigger momentum_guard_closed_tickets before update on public.momentum_tickets for each row execute function public.momentum_guard_closed_ticket();
grant execute on function public.momentum_my_role() to authenticated;
grant execute on function public.is_momentum_staff() to authenticated;
grant select on public.momentum_tickets, public.momentum_ticket_msgs to service_role;
grant update (user_pushed_at) on public.momentum_tickets to service_role;
grant execute on function public.is_momentum_staff() to service_role;
-- Ticket times come from the database clock, not each phone's or PC's (a clock a minute off made a
-- reply look already read, so no notification went out). Also: who is typing right now.
alter table public.momentum_tickets add column if not exists user_typing_at timestamptz;
alter table public.momentum_tickets add column if not exists admin_typing_at timestamptz;
create or replace function public.momentum_ticket_times() returns trigger
language plpgsql set search_path = public as $fn$
begin
  if tg_op = 'INSERT' then
    new.created_at := now(); new.updated_at := now();
    if new.user_seen_at is not null then new.user_seen_at := now(); end if;
    if new.admin_seen_at is not null then new.admin_seen_at := now(); end if;
    return new;
  end if;
  if new.updated_at is distinct from old.updated_at then new.updated_at := now(); end if;
  if new.user_seen_at is distinct from old.user_seen_at and new.user_seen_at is not null then new.user_seen_at := now(); end if;
  if new.admin_seen_at is distinct from old.admin_seen_at and new.admin_seen_at is not null then new.admin_seen_at := now(); end if;
  if new.user_pushed_at is distinct from old.user_pushed_at and new.user_pushed_at is not null then new.user_pushed_at := now(); end if;
  if new.solved_at is distinct from old.solved_at and new.solved_at is not null then new.solved_at := now(); end if;
  if new.user_typing_at is distinct from old.user_typing_at and new.user_typing_at is not null then new.user_typing_at := now(); end if;
  if new.admin_typing_at is distinct from old.admin_typing_at and new.admin_typing_at is not null then new.admin_typing_at := now(); end if;
  return new;
end $fn$;
drop trigger if exists momentum_ticket_times on public.momentum_tickets;
create trigger momentum_ticket_times before insert or update on public.momentum_tickets for each row execute function public.momentum_ticket_times();
-- a new message always moves its ticket to the top and says who wrote last, even if the app's own update fails
create or replace function public.momentum_msg_bumps_ticket() returns trigger
language plpgsql security definer set search_path = public as $fn$
begin
  update public.momentum_tickets set updated_at = now(), last_from = case when new.from_admin then 'admin' else 'user' end,
    user_typing_at = case when new.from_admin then user_typing_at else null end,
    admin_typing_at = case when new.from_admin then null else admin_typing_at end
  where id = new.ticket_id;
  return new;
end $fn$;
revoke all on function public.momentum_msg_bumps_ticket() from public, anon, authenticated;
drop trigger if exists momentum_msg_bumps_ticket on public.momentum_ticket_msgs;
create trigger momentum_msg_bumps_ticket after insert on public.momentum_ticket_msgs for each row execute function public.momentum_msg_bumps_ticket();

-- Verified points --------------------------------------------------------------
-- The database, not the phone, decides points. Every point has a row here with a reason.
alter table public.momentum_settings add column if not exists payout_pct int not null default 50;
alter table public.momentum_settings add column if not exists season_day date;
alter table public.momentum_settings add column if not exists daily_max int not null default 400;
alter table public.momentum_settings add column if not exists spot_check_pct int not null default 7;
insert into public.momentum_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.momentum_points (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  at timestamptz not null default now(),
  day date not null,
  kind text not null,          -- task, dose, scratch, gift, spend, redeem, admin, opening
  ref text not null,
  label text not null default '',
  pts int not null,
  status text not null default 'ok',   -- ok, held (waiting for a spot-check photo), void
  proof text,                  -- photo path in the momentum-proof bucket
  verified text,               -- photo, caregiver, timer
  value_inr numeric,           -- rewards: face value counted toward the monthly payout cap
  meta jsonb not null default '{}'::jsonb
);
create unique index if not exists momentum_points_live_ref on public.momentum_points (user_id, ref) where status <> 'void';
create index if not exists momentum_points_user_day on public.momentum_points (user_id, day);
alter table public.momentum_points enable row level security;
drop policy if exists "people read own points" on public.momentum_points;
create policy "people read own points" on public.momentum_points for select using (user_id = auth.uid());
drop policy if exists "admins manage points" on public.momentum_points;
create policy "admins manage points" on public.momentum_points
  for all using (public.is_momentum_admin()) with check (public.is_momentum_admin());

create table if not exists public.momentum_points_rejects (
  id bigint generated always as identity primary key,
  user_id uuid not null, at timestamptz not null default now(),
  kind text, item text, reason text not null
);
alter table public.momentum_points_rejects enable row level security;
drop policy if exists "admins read rejects" on public.momentum_points_rejects;
create policy "admins read rejects" on public.momentum_points_rejects for select using (public.is_momentum_admin());

create table if not exists public.momentum_timers (
  user_id uuid not null, task_id text not null, day date not null, started_at timestamptz not null default now(),
  primary key (user_id, task_id, day)
);
alter table public.momentum_timers enable row level security;

create table if not exists public.momentum_care_links (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  user_id uuid not null unique, created_at timestamptz not null default now()
);
alter table public.momentum_care_links enable row level security;

-- The rewards people can claim, and what each is worth (the app shows the same list)
create table if not exists public.momentum_rewards (
  id text primary key, name text not null, pts int not null, value_inr int not null, plus_only boolean not null default false
);
alter table public.momentum_rewards add column if not exists kind text not null default 'food';
alter table public.momentum_rewards add column if not exists partner text not null default '';
alter table public.momentum_rewards add column if not exists limited boolean not null default false;  -- a limited-time offer
alter table public.momentum_rewards add column if not exists active boolean not null default true;
alter table public.momentum_rewards add column if not exists starts_on date;
alter table public.momentum_rewards add column if not exists ends_on date;
alter table public.momentum_rewards add column if not exists stock int;     -- how many are left (empty = no limit)
alter table public.momentum_rewards add column if not exists created_at timestamptz not null default now();
alter table public.momentum_rewards enable row level security;
drop policy if exists "anyone reads rewards" on public.momentum_rewards;
create policy "anyone reads rewards" on public.momentum_rewards for select using (true);
drop policy if exists "admins manage rewards" on public.momentum_rewards;
create policy "admins manage rewards" on public.momentum_rewards for all using (public.is_momentum_admin()) with check (public.is_momentum_admin());
insert into public.momentum_rewards (id, name, pts, value_inr, plus_only) values
  ('cash25', '₹25 cashback', 250, 25, true), ('cash50', '₹50 cashback', 480, 50, true), ('cash100', '₹100 cashback', 940, 100, true),
  ('cafe', '20% off, up to ₹100', 150, 100, false), ('bowl', '₹75 off a healthy meal', 200, 75, false), ('thali', '₹60 off a lunch thali', 170, 60, false),
  ('dine', '₹150 off a dinner for two', 400, 150, true), ('grocery', '₹50 off fresh groceries', 180, 50, false),
  ('gym', 'Free gym day pass', 250, 150, false), ('movie', '₹100 off a movie ticket', 300, 100, true)
on conflict (id) do update set name = excluded.name, pts = excluded.pts, value_inr = excluded.value_inr, plus_only = excluded.plus_only;

-- Private photos for proof (pill strips, spot checks). Only the person and admins can see them.
insert into storage.buckets (id, name, public) values ('momentum-proof', 'momentum-proof', false) on conflict (id) do nothing;
drop policy if exists "people upload own proof" on storage.objects;
create policy "people upload own proof" on storage.objects for insert to authenticated
  with check (bucket_id = 'momentum-proof' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "people see own proof" on storage.objects;
create policy "people see own proof" on storage.objects for select to authenticated
  using (bucket_id = 'momentum-proof' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_momentum_admin()));

create or replace function public.momentum__reject(p_uid uuid, p_kind text, p_item text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $fn$
begin
  insert into public.momentum_points_rejects (user_id, kind, item, reason) values (p_uid, p_kind, p_item, p_reason);
  return jsonb_build_object('ok', false, 'reason', p_reason);
end $fn$;

create or replace function public.momentum__bal(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare plan text; pct int; cap int; mstart timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
  select coalesce(u.plan, 'basic') into plan from public.momentum_users u where u.id = p_uid;
  select coalesce(s.payout_pct, 50) into pct from public.momentum_settings s where s.id = 1;
  cap := floor((case when plan = 'plus' then 399 else 299 end) * coalesce(pct, 50) / 100.0);
  return (select jsonb_build_object(
    'balance', coalesce(sum(p.pts) filter (where p.status = 'ok'), 0),
    'lifetime', coalesce(sum(p.pts) filter (where p.status = 'ok' and p.pts > 0 and p.kind <> 'opening'), 0),
    'claimed_inr', coalesce(sum(p.value_inr) filter (where p.status = 'ok' and p.kind = 'redeem' and p.at >= mstart), 0),
    'cap_inr', cap,
    'held', coalesce(jsonb_agg(jsonb_build_object('ref', p.ref, 'label', p.label, 'pts', p.pts, 'day', p.day)) filter (where p.status = 'held' and p.at > now() - interval '48 hours'), '[]'::jsonb),
    'proofless', coalesce(jsonb_agg(jsonb_build_object('ref', p.ref, 'label', p.label, 'more', (p.meta ->> 'full')::int - p.pts)) filter (where p.status = 'ok' and p.kind = 'dose' and p.verified is null and p.day >= (now() at time zone 'Asia/Kolkata')::date - 1), '[]'::jsonb))
    from public.momentum_points p where p.user_id = p_uid);
end $fn$;

create or replace function public.momentum__proof_ok(p_uid uuid, p_path text) returns boolean
language sql stable security definer set search_path = public, storage as $fn$
  select p_path is not null and p_path like p_uid::text || '/%'
    and exists (select 1 from storage.objects o where o.bucket_id = 'momentum-proof' and o.name = p_path)
$fn$;

create or replace function public.momentum_balance() returns jsonb
language sql stable security definer set search_path = public as $fn$ select public.momentum__bal(auth.uid()) $fn$;

create or replace function public.momentum_earn(p_kind text, p_id text, p_day date, p_proof text default null) returns jsonb
language plpgsql security definer set search_path = public as $fn$
#variable_conflict use_column
declare
  uid uuid := auth.uid(); today date := (now() at time zone 'Asia/Kolkata')::date;
  d jsonb; plan text; mult numeric; st public.momentum_settings; t jsonb; m jsonb;
  pts int := 0; status text := 'ok'; verified text; meta jsonb := '{}'::jsonb; label text := '';
  r text := p_kind || ':' || coalesce(p_id, '') || ':' || p_day; earned int; n int; need int; started timestamptz; x float;
  dup public.momentum_points;
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Log in to earn verified points.'); end if;
  if p_day is null or p_day < today - 1 or p_day > today + 1 then return public.momentum__reject(uid, p_kind, p_id, 'Only today and yesterday can earn points.'); end if;
  select * into dup from public.momentum_points where user_id = uid and ref = r and status <> 'void';
  if found then return jsonb_build_object('ok', true, 'pts', dup.pts, 'status', dup.status, 'ref', r, 'again', true) || public.momentum__bal(uid); end if;
  select u.data, coalesce(u.plan, 'basic') into d, plan from public.momentum_users u where u.id = uid;
  if d is null then return jsonb_build_object('ok', false, 'reason', 'Your account has not synced yet.', 'retry', true); end if;
  mult := case when plan = 'plus' then 1.5 else 1 end;
  select * into st from public.momentum_settings where id = 1;
  select coalesce(sum(p.pts), 0) into earned from public.momentum_points p
    where p.user_id = uid and p.day = p_day and p.kind in ('task', 'dose', 'scratch', 'gift') and p.status <> 'void';

  if p_kind = 'task' then
    select e into t from jsonb_array_elements(coalesce(d -> 'tasks', '[]'::jsonb)) e where e ->> 'id' = p_id limit 1;
    if t is null then return jsonb_build_object('ok', false, 'reason', 'Your account has not synced yet.', 'retry', true); end if;
    if not (t ->> 'repeat' = 'daily' or (t ->> 'repeat' = 'weekdays' and extract(isodow from p_day) between 1 and 5) or (t ->> 'repeat' = 'once' and t ->> 'date' = p_day::text)) then
      return public.momentum__reject(uid, p_kind, p_id, 'That task isn''t on the schedule for that day.'); end if;
    label := coalesce(t ->> 'title', 'Task');
    select count(*) into n from public.momentum_points p where p.user_id = uid and p.day = p_day and p.kind = 'task' and p.status <> 'void' and p.pts > 0;
    if n < 8 then pts := round((case t ->> 'size' when 'l' then 35 when 'm' then 20 else 10 end) * mult); end if;
    if coalesce((t ->> 'timed')::int, 0) > 0 then
      select tm.started_at into started from public.momentum_timers tm where tm.user_id = uid and tm.task_id = p_id and tm.day = p_day;
      if started is null or now() - started < make_interval(secs => (t ->> 'timed')::int * 60 - 10) then
        return public.momentum__reject(uid, p_kind, p_id, 'Finish the timer first.'); end if;
      verified := 'timer';
    elsif pts > 0 and random() * 100 < coalesce(st.spot_check_pct, 7) then status := 'held';
    end if;
  elsif p_kind = 'dose' then
    select e into m from jsonb_array_elements(coalesce(d -> 'meds', '[]'::jsonb)) e where e ->> 'id' = split_part(p_id, '@', 1) limit 1;
    if m is null then return jsonb_build_object('ok', false, 'reason', 'Your account has not synced yet.', 'retry', true); end if;
    if coalesce((m ->> 'paused')::boolean, false) then return public.momentum__reject(uid, p_kind, p_id, 'That medicine is paused.'); end if;
    if not coalesce(m -> 'times', '[]'::jsonb) ? split_part(p_id, '@', 2) then return public.momentum__reject(uid, p_kind, p_id, 'That isn''t a scheduled dose time.'); end if;
    if coalesce(m ->> 'addedOn', '') >= p_day::text then return public.momentum__reject(uid, p_kind, p_id, 'A new medicine earns points from the next day.'); end if;
    label := coalesce(m ->> 'name', 'Medicine') || ' (' || split_part(p_id, '@', 2) || ')';
    meta := jsonb_build_object('full', round(10 * mult));
    if public.momentum__proof_ok(uid, p_proof) then pts := round(10 * mult); verified := 'photo';
    else pts := round(5 * mult); end if;
  elsif p_kind = 'scratch' then
    select count(*) into need from jsonb_array_elements(coalesce(d -> 'tasks', '[]'::jsonb)) e
      where e ->> 'repeat' = 'daily' or (e ->> 'repeat' = 'weekdays' and extract(isodow from p_day) between 1 and 5) or (e ->> 'repeat' = 'once' and e ->> 'date' = p_day::text);
    select count(*) into n from public.momentum_points p where p.user_id = uid and p.day = p_day and p.kind = 'task' and p.status <> 'void';
    if least(need, 3) = 0 or n < least(need, 3) then return public.momentum__reject(uid, p_kind, p_id, 'Finish your daily goal first.'); end if;
    x := random() * 100; label := 'Scratch card';
    pts := case when x < 30 then 5 when x < 60 then 10 when x < 80 then 15 when x < 92 then 20 when x < 98 then 30 else 50 end;
  elsif p_kind = 'gift' then
    if coalesce(st.season, '') not in ('christmas', 'diwali', 'holi', 'newyear', 'halloween', 'sankranti') or (st.season_ends is not null and today > st.season_ends) then
      return public.momentum__reject(uid, p_kind, p_id, 'There is no gift today.'); end if;
    label := (case st.season when 'christmas' then 'Christmas' when 'diwali' then 'Diwali' when 'holi' then 'Holi' when 'newyear' then 'New Year' when 'halloween' then 'Halloween' else 'Makar Sankranti' end) || ' gift';
    pts := (array[5, 10, 10, 15, 15, 20])[1 + floor(random() * 6)::int];
  else
    return public.momentum__reject(uid, p_kind, p_id, 'Unknown kind of points.');
  end if;

  pts := greatest(0, least(pts, coalesce(st.daily_max, 400) - earned));
  insert into public.momentum_points (user_id, day, kind, ref, label, pts, status, proof, verified, meta)
    values (uid, p_day, p_kind, r, label, pts, status, case when verified = 'photo' then p_proof end, verified, meta);
  return jsonb_build_object('ok', true, 'pts', pts, 'status', status, 'verified', verified, 'ref', r) || public.momentum__bal(uid);
end $fn$;

-- Add a photo: confirms a spot check, or upgrades a dose to full points
create or replace function public.momentum_prove(p_ref text, p_proof text) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare uid uuid := auth.uid(); row public.momentum_points;
begin
  if not public.momentum__proof_ok(uid, p_proof) then return public.momentum__reject(uid, 'proof', p_ref, 'The photo didn''t upload.'); end if;
  select * into row from public.momentum_points where user_id = uid and ref = p_ref and status in ('ok', 'held') limit 1;
  if not found then return jsonb_build_object('ok', false, 'reason', 'Nothing to prove.'); end if;
  update public.momentum_points set status = 'ok', proof = p_proof, verified = 'photo',
    pts = case when kind = 'dose' and meta ? 'full' then (meta ->> 'full')::int else pts end
  where id = row.id;
  return jsonb_build_object('ok', true) || public.momentum__bal(uid);
end $fn$;

create or replace function public.momentum_undo(p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare uid uuid := auth.uid();
begin
  update public.momentum_points set status = 'void'
    where user_id = uid and ref = p_ref and status <> 'void' and kind in ('task', 'dose') and day >= (now() at time zone 'Asia/Kolkata')::date - 1;
  return jsonb_build_object('ok', true) || public.momentum__bal(uid);
end $fn$;

create or replace function public.momentum_timer_start(p_task text, p_day date) returns timestamptz
language plpgsql security definer set search_path = public as $fn$
declare t timestamptz;
begin
  if auth.uid() is null then return null; end if;
  insert into public.momentum_timers (user_id, task_id, day) values (auth.uid(), p_task, p_day) on conflict do nothing;
  select started_at into t from public.momentum_timers where user_id = auth.uid() and task_id = p_task and day = p_day;
  return t;
end $fn$;

-- Spend points on in-app things (streak freezes, outfits). Can't go below zero.
create or replace function public.momentum_spend(p_ref text, p_pts int, p_label text) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare uid uuid := auth.uid(); bal int;
begin
  if uid is null or p_pts is null or p_pts <= 0 or p_pts > 100000 then return jsonb_build_object('ok', false, 'reason', 'Not allowed.'); end if;
  if exists (select 1 from public.momentum_points where user_id = uid and ref = p_ref and status <> 'void') then return jsonb_build_object('ok', true, 'again', true) || public.momentum__bal(uid); end if;
  bal := (public.momentum__bal(uid) ->> 'balance')::int;
  if bal < p_pts then return public.momentum__reject(uid, 'spend', p_ref, 'Not enough verified points.'); end if;
  insert into public.momentum_points (user_id, day, kind, ref, label, pts) values (uid, (now() at time zone 'Asia/Kolkata')::date, 'spend', p_ref, left(coalesce(p_label, ''), 80), -p_pts);
  return jsonb_build_object('ok', true) || public.momentum__bal(uid);
end $fn$;

-- Claim a reward: enough verified points, Plus-only rewards need Plus, and the monthly payout cap
create or replace function public.momentum_redeem(p_reward text, p_ref text, p_upi text default null) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare uid uuid := auth.uid(); rw public.momentum_rewards; b jsonb; plan text; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Log in to claim rewards.'); end if;
  -- "for update": two people claiming the last offer at once can't both get it
  select * into rw from public.momentum_rewards where id = p_reward for update;
  if not found then return public.momentum__reject(uid, 'redeem', p_reward, 'Unknown reward.'); end if;
  if exists (select 1 from public.momentum_points where user_id = uid and ref = p_ref and status <> 'void') then return jsonb_build_object('ok', true, 'again', true) || public.momentum__bal(uid); end if;
  if not rw.active or (rw.starts_on is not null and today < rw.starts_on) or (rw.ends_on is not null and today > rw.ends_on) then
    return public.momentum__reject(uid, 'redeem', p_reward, 'This offer has ended.'); end if;
  if rw.stock is not null and rw.stock <= 0 then return public.momentum__reject(uid, 'redeem', p_reward, 'This offer has sold out.'); end if;
  if rw.limited and exists (select 1 from public.momentum_points where user_id = uid and kind = 'redeem' and status <> 'void' and meta ->> 'reward' = rw.id) then
    return public.momentum__reject(uid, 'redeem', p_reward, 'You''ve already claimed this offer.'); end if;
  select coalesce(u.plan, 'basic') into plan from public.momentum_users u where u.id = uid;
  if rw.plus_only and plan <> 'plus' then return public.momentum__reject(uid, 'redeem', p_reward, 'This reward is for Plus members.'); end if;
  b := public.momentum__bal(uid);
  if (b ->> 'balance')::int < rw.pts then return public.momentum__reject(uid, 'redeem', p_reward, 'Not enough verified points yet.'); end if;
  if (b ->> 'claimed_inr')::numeric + rw.value_inr > (b ->> 'cap_inr')::numeric then
    return public.momentum__reject(uid, 'redeem', p_reward, 'That would go over this month''s reward limit.'); end if;
  insert into public.momentum_points (user_id, day, kind, ref, label, pts, value_inr, meta)
    values (uid, (now() at time zone 'Asia/Kolkata')::date, 'redeem', p_ref, rw.name, -rw.pts, rw.value_inr, jsonb_build_object('reward', rw.id, 'upi', p_upi));
  if rw.stock is not null then update public.momentum_rewards set stock = stock - 1 where id = rw.id; end if;
  return jsonb_build_object('ok', true) || public.momentum__bal(uid);
end $fn$;

-- Caregiver confirmation link: the caregiver opens it and confirms doses (full points)
create or replace function public.momentum_care_link() returns text
language plpgsql security definer set search_path = public as $fn$
declare t text;
begin
  if auth.uid() is null then return null; end if;
  insert into public.momentum_care_links (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select token into t from public.momentum_care_links where user_id = auth.uid();
  return t;
end $fn$;
create or replace function public.momentum_care_view(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare uid uuid; nm text;
begin
  select user_id into uid from public.momentum_care_links where token = p_token;
  if uid is null then return null; end if;
  select coalesce(nullif(u.name, ''), 'Your person') into nm from public.momentum_users u where u.id = uid;
  return jsonb_build_object('name', nm, 'doses', coalesce((select jsonb_agg(jsonb_build_object('ref', p.ref, 'label', p.label, 'day', p.day, 'at', p.at, 'confirmed', p.verified is not null) order by p.at desc)
    from public.momentum_points p where p.user_id = uid and p.kind = 'dose' and p.status = 'ok' and p.day >= (now() at time zone 'Asia/Kolkata')::date - 1), '[]'::jsonb));
end $fn$;
create or replace function public.momentum_care_confirm(p_token text, p_ref text) returns boolean
language plpgsql security definer set search_path = public as $fn$
declare uid uuid;
begin
  select user_id into uid from public.momentum_care_links where token = p_token;
  if uid is null then return false; end if;
  update public.momentum_points set verified = 'caregiver', pts = coalesce((meta ->> 'full')::int, pts),
    meta = meta || jsonb_build_object('confirmed_at', now())
  where user_id = uid and ref = p_ref and kind = 'dose' and status = 'ok' and verified is null;
  return found;
end $fn$;

drop policy if exists "people delete own proof" on storage.objects;
create policy "people delete own proof" on storage.objects for delete to authenticated
  using (bucket_id = 'momentum-proof' and (storage.foldername(name))[1] = auth.uid()::text);
-- "Delete my account data": everything except records of rewards that were paid
create or replace function public.momentum_forget_me() returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if auth.uid() is null then return; end if;
  delete from public.momentum_points where user_id = auth.uid() and kind <> 'redeem';
  update public.momentum_points set proof = null, label = 'Reward', meta = jsonb_build_object('reward', meta ->> 'reward') where user_id = auth.uid();
  delete from public.momentum_points_rejects where user_id = auth.uid();
  delete from public.momentum_timers where user_id = auth.uid();
  delete from public.momentum_care_links where user_id = auth.uid();
  delete from public.momentum_referrals where friend = auth.uid() or referrer = auth.uid();
  delete from public.momentum_ref_codes where user_id = auth.uid();
end $fn$;
grant execute on function public.momentum_forget_me() to authenticated;

-- Opening balance for people who had points before verified points existed (once, at most 1,500)
insert into public.momentum_points (user_id, day, kind, ref, label, pts)
select u.id, (now() at time zone 'Asia/Kolkata')::date, 'opening', 'opening', 'Opening balance', least(greatest(u.points, 0), 1500)
from public.momentum_users u
where not exists (select 1 from public.momentum_points p where p.user_id = u.id);

revoke all on function public.momentum__reject(uuid, text, text, text), public.momentum__bal(uuid), public.momentum__proof_ok(uuid, text) from public, anon, authenticated;
grant select on public.momentum_points to authenticated;
grant insert, update, delete on public.momentum_points to authenticated;
grant select on public.momentum_points_rejects to authenticated;
grant select on public.momentum_rewards to anon, authenticated;
grant insert, update, delete on public.momentum_rewards to authenticated;
grant execute on function public.momentum_balance(), public.momentum_earn(text, text, date, text), public.momentum_prove(text, text),
  public.momentum_undo(text), public.momentum_timer_start(text, date), public.momentum_spend(text, int, text),
  public.momentum_redeem(text, text, text), public.momentum_care_link() to authenticated;
grant execute on function public.momentum_care_view(text), public.momentum_care_confirm(text, text) to anon, authenticated;
grant update (payout_pct, daily_max, spot_check_pct) on public.momentum_settings to authenticated;

-- Custom roles ---------------------------------------------------------------
-- Each role sets every area to 0 (no access), 1 (view) or 2 (edit). The database checks these
-- on every request. Nobody can give a role more access than they have themselves.
-- Areas: support, users, health, points, news, settings, team, log
create table if not exists public.momentum_roles (
  id text primary key,
  name text not null,
  perms jsonb not null default '{}'::jsonb,
  builtin boolean not null default false,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.momentum_roles enable row level security;
insert into public.momentum_roles (id, name, perms, builtin) values
  ('admin', 'Admin', '{"support":2,"users":2,"health":2,"points":2,"news":2,"settings":2,"team":2,"log":2}', true),
  ('support', 'Support agent', '{"support":2,"users":0,"health":0,"points":0,"news":0,"settings":0,"team":0,"log":0}', true)
on conflict (id) do update set name = excluded.name, perms = excluded.perms, builtin = true;
alter table public.momentum_admins drop constraint if exists momentum_admins_role_check;
-- whoever was on the admin list before roles existed is an owner
alter table public.momentum_admins add column if not exists owner boolean not null default true;
alter table public.momentum_admins alter column owner set default false;
update public.momentum_admins set role = 'admin' where role is null or role not in (select id from public.momentum_roles);
do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'momentum_admins_role_fk') then
    alter table public.momentum_admins add constraint momentum_admins_role_fk foreign key (role) references public.momentum_roles (id) on update cascade;
  end if;
end $do$;

create or replace function public.momentum_owner() returns boolean
language sql stable security definer set search_path = public as $fn$
  select coalesce(public.momentum_is_owner(), false) or exists (select 1 from public.momentum_admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active and owner)
$fn$;
create or replace function public.momentum_level(p_area text) returns int
language sql stable security definer set search_path = public as $fn$
  select case when public.momentum_owner() then 2 else coalesce((
    select least(2, greatest(0, coalesce((r.perms ->> p_area)::int, 0)))
    from public.momentum_admins a join public.momentum_roles r on r.id = a.role
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and a.active limit 1), 0) end
$fn$;
create or replace function public.momentum_can(p_area text, p_level int default 1) returns boolean
language sql stable security definer set search_path = public as $fn$ select public.momentum_level(p_area) >= p_level $fn$;
create or replace function public.momentum_is_team() returns boolean
language sql stable security definer set search_path = public as $fn$
  select public.momentum_owner() or exists (select 1 from public.momentum_admins where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) and active)
$fn$;
-- "full admin" = edit on every area (the old admin checks keep working with this meaning)
create or replace function public.is_momentum_admin() returns boolean
language sql stable security definer set search_path = public as $fn$
  select public.momentum_owner() or (select bool_and(public.momentum_level(a) = 2)
    from unnest(array['support', 'users', 'health', 'points', 'news', 'settings', 'team', 'log']) a)
$fn$;
create or replace function public.is_momentum_staff() returns boolean
language sql stable security definer set search_path = public as $fn$ select public.momentum_can('support', 1) $fn$;
create or replace function public.momentum_my_role() returns text
language sql stable security definer set search_path = public as $fn$
  select case when public.is_momentum_admin() then 'admin' when public.momentum_is_team() then 'support' end
$fn$;
create or replace function public.momentum_my_access() returns jsonb
language sql stable security definer set search_path = public as $fn$
  select case when not public.momentum_is_team() then null else jsonb_build_object(
    'owner', public.momentum_owner(),
    'role', (select a.role from public.momentum_admins a where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')) limit 1),
    'role_name', coalesce((select r.name from public.momentum_admins a join public.momentum_roles r on r.id = a.role where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')) limit 1), 'Owner'),
    'perms', (select jsonb_object_agg(a, public.momentum_level(a)) from unnest(array['support', 'users', 'health', 'points', 'news', 'settings', 'team', 'log']) a)) end
$fn$;

-- Nobody can hand out more access than they have, change their own access, or touch an owner.
create or replace function public.momentum_guard_roles() returns trigger
language plpgsql set search_path = public as $fn$
declare a text;
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if not public.momentum_can('team', 2) then raise exception 'You can''t change roles.'; end if;
  if tg_op <> 'INSERT' and old.builtin then raise exception 'Built-in roles can''t be changed. Make a copy instead.'; end if;
  if tg_op = 'DELETE' then
    if exists (select 1 from public.momentum_admins where role = old.id) then raise exception 'People still have this role. Give them another role first.'; end if;
    return old;
  end if;
  new.builtin := false; new.updated_at := now();
  foreach a in array array['support', 'users', 'health', 'points', 'news', 'settings', 'team', 'log'] loop
    if coalesce((new.perms ->> a)::int, 0) > public.momentum_level(a) then
      raise exception 'You can''t give a role more access than you have (%).', a; end if;
  end loop;
  if coalesce((new.perms ->> 'users')::int, 0) = 2 and coalesce((new.perms ->> 'health')::int, 0) = 0 then
    raise exception 'Editing users includes their health data, so health needs at least view.'; end if;
  return new;
end $fn$;
drop trigger if exists momentum_guard_roles on public.momentum_roles;
create trigger momentum_guard_roles before insert or update or delete on public.momentum_roles for each row execute function public.momentum_guard_roles();

create or replace function public.momentum_guard_team() returns trigger
language plpgsql set search_path = public as $fn$
declare a text; p jsonb; me text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if not public.momentum_can('team', 2) then raise exception 'You can''t change the team.'; end if;
  if tg_op <> 'INSERT' and lower(old.email) = me then raise exception 'You can''t change your own access. Ask another admin.'; end if;
  if tg_op <> 'INSERT' and old.owner and not public.momentum_owner() then raise exception 'Only an owner can change an owner.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.owner and not public.momentum_owner() then raise exception 'Only an owner can make someone an owner.'; end if;
  select perms into p from public.momentum_roles where id = new.role;
  foreach a in array array['support', 'users', 'health', 'points', 'news', 'settings', 'team', 'log'] loop
    if coalesce((p ->> a)::int, 0) > public.momentum_level(a) then
      raise exception 'You can''t give someone more access than you have (%).', a; end if;
  end loop;
  return new;
end $fn$;
drop trigger if exists momentum_guard_team on public.momentum_admins;
create trigger momentum_guard_team before insert or update or delete on public.momentum_admins for each row execute function public.momentum_guard_team();

-- Who can see and change what, area by area (added next to the full-admin rules above)
drop policy if exists "team views roles" on public.momentum_roles;
create policy "team views roles" on public.momentum_roles for select using (public.momentum_can('team', 1));
drop policy if exists "team edits roles" on public.momentum_roles;
create policy "team edits roles" on public.momentum_roles for all using (public.momentum_can('team', 2)) with check (public.momentum_can('team', 2));
drop policy if exists "team views team" on public.momentum_admins;
create policy "team views team" on public.momentum_admins for select using (public.momentum_can('team', 1));
drop policy if exists "team edits team" on public.momentum_admins;
create policy "team edits team" on public.momentum_admins for all using (public.momentum_can('team', 2)) with check (public.momentum_can('team', 2));
drop policy if exists "user editors read users" on public.momentum_users;
create policy "user editors read users" on public.momentum_users for select using (public.momentum_can('users', 2));
drop policy if exists "user editors update users" on public.momentum_users;
create policy "user editors update users" on public.momentum_users for update using (public.momentum_can('users', 2)) with check (public.momentum_can('users', 2));
drop policy if exists "user editors delete users" on public.momentum_users;
create policy "user editors delete users" on public.momentum_users for delete using (public.momentum_can('users', 2));
drop policy if exists "user viewers read notes" on public.momentum_admin_notes;
create policy "user viewers read notes" on public.momentum_admin_notes for select using (public.momentum_can('users', 1));
drop policy if exists "user editors write notes" on public.momentum_admin_notes;
create policy "user editors write notes" on public.momentum_admin_notes for all using (public.momentum_can('users', 2)) with check (public.momentum_can('users', 2));
drop policy if exists "log viewers read log" on public.momentum_admin_log;
create policy "log viewers read log" on public.momentum_admin_log for select using (public.momentum_can('log', 1));
drop policy if exists "staff write own log" on public.momentum_admin_log;
create policy "staff write own log" on public.momentum_admin_log
  for insert with check (public.momentum_is_team() and lower(admin_email) = lower(auth.jwt() ->> 'email'));
drop policy if exists "news editors manage announcements" on public.momentum_announcements;
create policy "news editors manage announcements" on public.momentum_announcements for all using (public.momentum_can('news', 2)) with check (public.momentum_can('news', 2));
drop policy if exists "settings editors manage settings" on public.momentum_settings;
create policy "settings editors manage settings" on public.momentum_settings for all using (public.momentum_can('settings', 2)) with check (public.momentum_can('settings', 2));
drop policy if exists "settings viewers see phones" on public.momentum_push_subs;
create policy "settings viewers see phones" on public.momentum_push_subs for select using (public.momentum_can('settings', 1));
drop policy if exists "points viewers read points" on public.momentum_points;
create policy "points viewers read points" on public.momentum_points for select using (public.momentum_can('points', 1));
drop policy if exists "points editors add admin points" on public.momentum_points;
create policy "points editors add admin points" on public.momentum_points for insert with check (public.momentum_can('points', 2) and kind = 'admin');
drop policy if exists "points editors update points" on public.momentum_points;
create policy "points editors update points" on public.momentum_points for update using (public.momentum_can('points', 2)) with check (public.momentum_can('points', 2));
drop policy if exists "points viewers read rejects" on public.momentum_points_rejects;
create policy "points viewers read rejects" on public.momentum_points_rejects for select using (public.momentum_can('points', 1));
drop policy if exists "points viewers see proof" on storage.objects;
create policy "points viewers see proof" on storage.objects for select to authenticated using (bucket_id = 'momentum-proof' and public.momentum_can('points', 1));
-- tickets: view needs support view; replying and changing status needs support edit
drop policy if exists "staff manage tickets" on public.momentum_tickets;
drop policy if exists "support viewers read tickets" on public.momentum_tickets;
create policy "support viewers read tickets" on public.momentum_tickets for select using (public.momentum_can('support', 1));
drop policy if exists "support editors change tickets" on public.momentum_tickets;
create policy "support editors change tickets" on public.momentum_tickets for update using (public.momentum_can('support', 2)) with check (public.momentum_can('support', 2));
drop policy if exists "staff manage ticket messages" on public.momentum_ticket_msgs;
drop policy if exists "support viewers read messages" on public.momentum_ticket_msgs;
create policy "support viewers read messages" on public.momentum_ticket_msgs for select using (public.momentum_can('support', 1));
drop policy if exists "support editors reply" on public.momentum_ticket_msgs;
create policy "support editors reply" on public.momentum_ticket_msgs for insert with check (public.momentum_can('support', 2) and from_admin);

-- People who can only VIEW users get contact details masked and, without health access, no medicines.
create or replace function public.momentum__mask_email(e text) returns text language sql immutable as $fn$
  select case when e is null or position('@' in e) = 0 then e else left(e, 1) || '****@' || split_part(e, '@', 2) end
$fn$;
create or replace function public.momentum_staff_users() returns setof jsonb
language plpgsql stable security definer set search_path = public as $fn$
declare lu int := public.momentum_level('users'); lh int := public.momentum_level('health');
begin
  if lu < 1 then return; end if;
  return query
  select (to_jsonb(u) - 'data')
    || jsonb_build_object('email', case when lu >= 2 then u.email else public.momentum__mask_email(u.email) end, 'masked', lu < 2)
    || case when lh >= 1 then '{}'::jsonb else jsonb_build_object('meds_count', null, 'doses_today', null) end
    || jsonb_build_object('data', case when lh >= 1 then coalesce(u.data, '{}'::jsonb) else
         (coalesce(u.data, '{}'::jsonb) - 'meds')
         || jsonb_build_object('meds', '[]'::jsonb, 'healthHidden', true,
              'log', coalesce((select jsonb_object_agg(k, v - 'doses' - 'dosePts' - 'noStock') from jsonb_each(coalesce(u.data -> 'log', '{}'::jsonb)) e(k, v)), '{}'::jsonb),
              'history', coalesce((select jsonb_agg(h) from jsonb_array_elements(coalesce(u.data -> 'history', '[]'::jsonb)) h
                 where not exists (select 1 from jsonb_array_elements(coalesce(u.data -> 'meds', '[]'::jsonb)) m where h ->> 'label' like (m ->> 'name') || '%')), '[]'::jsonb))
       end
       || case when lu >= 2 or u.data -> 'caregiver' is null then '{}'::jsonb
          else jsonb_build_object('caregiver', (u.data -> 'caregiver') || jsonb_build_object('phone', case when coalesce(u.data -> 'caregiver' ->> 'phone', '') = '' then '' else '••••' || right(u.data -> 'caregiver' ->> 'phone', 4) end)) end)
  from public.momentum_users u order by u.last_seen desc nulls last;
end $fn$;
-- Reveal one person's contact details (logged)
create or replace function public.momentum_reveal(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare u public.momentum_users;
begin
  if not public.momentum_can('users', 1) then raise exception 'No access.'; end if;
  select * into u from public.momentum_users where id = p_user;
  if not found then return null; end if;
  insert into public.momentum_admin_log (admin_email, user_id, user_email, action, detail)
    values (coalesce(auth.jwt() ->> 'email', '?'), u.id, u.email, 'reveal', jsonb_build_object('what', 'contact details'));
  return jsonb_build_object('email', u.email, 'phone', u.data -> 'caregiver' ->> 'phone');
end $fn$;

-- Two-person rule: big point changes, deleting someone's data and payouts need a second person.
alter table public.momentum_points add column if not exists paid_at timestamptz;
alter table public.momentum_points add column if not exists paid_by text;
create table if not exists public.momentum_approvals (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('points', 'delete', 'payout')),
  user_id uuid, user_email text,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  requested_by text not null, requested_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz, note text
);
alter table public.momentum_approvals enable row level security;
drop policy if exists "team reads approvals" on public.momentum_approvals;
create policy "team reads approvals" on public.momentum_approvals for select using (public.momentum_is_team());

create or replace function public.momentum_guard_points() returns trigger
language plpgsql set search_path = public as $fn$
begin
  if current_user <> 'authenticated' or public.momentum_owner() then return new; end if;
  if tg_op = 'INSERT' and new.kind = 'admin' and abs(new.pts) > 1000 then raise exception 'Changes over 1,000 points need a second person to approve.'; end if;
  if tg_op = 'UPDATE' and new.paid_at is distinct from old.paid_at then raise exception 'Payouts need a second person to approve.'; end if;
  return new;
end $fn$;
drop trigger if exists momentum_guard_points on public.momentum_points;
create trigger momentum_guard_points before insert or update on public.momentum_points for each row execute function public.momentum_guard_points();
create or replace function public.momentum_guard_user_delete() returns trigger
language plpgsql set search_path = public as $fn$
begin
  if current_user <> 'authenticated' or old.id = auth.uid() or public.momentum_owner() then return old; end if;
  raise exception 'Deleting someone''s data needs a second person to approve.';
end $fn$;
drop trigger if exists momentum_guard_user_delete on public.momentum_users;
create trigger momentum_guard_user_delete before delete on public.momentum_users for each row execute function public.momentum_guard_user_delete();

create or replace function public.momentum_request_approval(p_kind text, p_user uuid, p_user_email text, p_payload jsonb) returns bigint
language plpgsql security definer set search_path = public as $fn$
declare id bigint; me text := coalesce(auth.jwt() ->> 'email', '');
begin
  if not public.momentum_can(case p_kind when 'delete' then 'users' else 'points' end, 2) then raise exception 'You can''t ask for this.'; end if;
  insert into public.momentum_approvals (kind, user_id, user_email, payload, requested_by) values (p_kind, p_user, p_user_email, coalesce(p_payload, '{}'::jsonb), me) returning momentum_approvals.id into id;
  insert into public.momentum_admin_log (admin_email, user_id, user_email, action, detail) values (me, p_user, p_user_email, 'approval.requested', jsonb_build_object('id', id, 'kind', p_kind) || coalesce(p_payload, '{}'::jsonb));
  return id;
end $fn$;
create or replace function public.momentum_decide(p_id bigint, p_ok boolean, p_note text default null) returns text
language plpgsql security definer set search_path = public as $fn$
declare a public.momentum_approvals; me text := coalesce(auth.jwt() ->> 'email', '');
begin
  select * into a from public.momentum_approvals where id = p_id for update;
  if not found or a.status <> 'pending' then return 'This request was already handled.'; end if;
  if lower(a.requested_by) = lower(me) then return 'Someone else has to approve your own request.'; end if;
  if not public.momentum_can(case a.kind when 'delete' then 'users' else 'points' end, 2) then return 'You can''t approve this.'; end if;
  if p_ok then
    if a.kind = 'points' then
      insert into public.momentum_points (user_id, day, kind, ref, label, pts, meta)
        values (a.user_id, (now() at time zone 'Asia/Kolkata')::date, 'admin', 'admin:approval:' || a.id, coalesce(a.payload ->> 'reason', 'Adjusted by MOMENTUM support'), (a.payload ->> 'pts')::int, jsonb_build_object('by', a.requested_by, 'approved_by', me));
    elsif a.kind = 'delete' then
      delete from public.momentum_points where user_id = a.user_id and kind <> 'redeem';
      delete from public.momentum_admin_notes where user_id = a.user_id;
      delete from public.momentum_push_subs where user_id = a.user_id;
      delete from public.momentum_users where id = a.user_id;
    elsif a.kind = 'payout' then
      update public.momentum_points set paid_at = now(), paid_by = a.requested_by
        where kind = 'redeem' and paid_at is null and id in (select (jsonb_array_elements_text(a.payload -> 'ids'))::bigint);
    end if;
  end if;
  update public.momentum_approvals set status = case when p_ok then 'approved' else 'rejected' end, decided_by = me, decided_at = now(), note = p_note where id = a.id;
  insert into public.momentum_admin_log (admin_email, user_id, user_email, action, detail)
    values (me, a.user_id, a.user_email, case when p_ok then 'approval.approved' else 'approval.rejected' end, jsonb_build_object('id', a.id, 'kind', a.kind, 'requested_by', a.requested_by) || a.payload);
  return 'ok';
end $fn$;

grant select, insert, update, delete on public.momentum_roles to authenticated;
grant select on public.momentum_approvals to authenticated;
grant execute on function public.momentum_my_access(), public.momentum_level(text), public.momentum_can(text, int), public.momentum_staff_users(),
  public.momentum_reveal(uuid), public.momentum_request_approval(text, uuid, text, jsonb), public.momentum_decide(bigint, boolean, text) to authenticated;

-- Let signed-in users and the app reach these tables (row level security above still decides who sees what)
grant select, insert on public.momentum_admin_log to authenticated;
grant select, insert, update, delete on public.momentum_admin_notes to authenticated;
grant select on public.momentum_announcements to anon, authenticated;
grant insert, update, delete on public.momentum_announcements to authenticated;
grant select, update, delete on public.momentum_users to authenticated;
grant select, insert, update, delete on public.momentum_push_subs to authenticated;
-- A phone that was connected under another account moves to whoever is signed in on it now
-- (only the phone itself knows its endpoint, so nobody can take someone else's).
create or replace function public.momentum_claim_phone(p_endpoint text, p_sub jsonb, p_tz text) returns void
language plpgsql security definer set search_path = public as $fn$
begin
  if auth.uid() is null then raise exception 'Log in first.'; end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or p_sub ->> 'endpoint' is distinct from p_endpoint then raise exception 'Not a phone subscription.'; end if;
  delete from public.momentum_push_subs where endpoint = p_endpoint;
  insert into public.momentum_push_subs (endpoint, user_id, sub, tz) values (p_endpoint, auth.uid(), p_sub, coalesce(nullif(p_tz, ''), 'Asia/Kolkata'));
end $fn$;
revoke all on function public.momentum_claim_phone(text, jsonb, text) from public, anon;
grant execute on function public.momentum_claim_phone(text, jsonb, text) to authenticated;
grant all on public.momentum_push_subs, public.momentum_push_sent, public.momentum_push_config to service_role;
grant select on public.momentum_users to service_role;
grant select, update on public.momentum_announcements to service_role;

-- Challenges ------------------------------------------------------------------
-- A 7-day challenge pays a one-off bonus, checked against the person's own verified points
-- (held or voided points don't count). Each challenge can be won once every 30 days.
create or replace function public.momentum_challenge_claim(p_id text, p_start date) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare
  uid uuid := auth.uid(); today date := (now() at time zone 'Asia/Kolkata')::date;
  d jsonb; got int := 0; need int; bonus int; title text; sched int := 0;
  r text := 'challenge:' || coalesce(p_id, '') || ':' || coalesce(p_start::text, '');
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Log in to win challenge bonuses.'); end if;
  select x.need, x.bonus, x.title into need, bonus, title from (values
    ('streak7', 7, 100, '7-day streak'), ('meds7', 7, 150, 'Perfect medicine week'), ('tasks25', 25, 120, '25 tasks in a week'),
    ('move5', 5, 100, 'Move 5 days'), ('early5', 5, 100, 'Early riser')) x(id, need, bonus, title) where x.id = p_id;
  if need is null then return public.momentum__reject(uid, 'challenge', p_id, 'Unknown challenge.'); end if;
  if p_start is null or p_start > today then return public.momentum__reject(uid, 'challenge', p_id, 'That challenge hasn''t started yet.'); end if;
  if p_start < today - 13 then return public.momentum__reject(uid, 'challenge', p_id, 'That challenge has ended.'); end if;
  if exists (select 1 from public.momentum_points where user_id = uid and ref = r and status <> 'void') then
    return jsonb_build_object('ok', true, 'again', true, 'pts', bonus) || public.momentum__bal(uid); end if;
  if exists (select 1 from public.momentum_points where user_id = uid and kind = 'challenge' and status <> 'void' and meta ->> 'challenge' = p_id and day > today - 30) then
    return public.momentum__reject(uid, 'challenge', p_id, 'You won this challenge recently. Try another one!'); end if;
  select u.data into d from public.momentum_users u where u.id = uid;
  select coalesce(sum(jsonb_array_length(coalesce(e -> 'times', '[]'::jsonb))), 0) into sched
    from jsonb_array_elements(coalesce(d -> 'meds', '[]'::jsonb)) e where not coalesce((e ->> 'paused')::boolean, false);
  if p_id = 'meds7' and sched = 0 then return public.momentum__reject(uid, 'challenge', p_id, 'Add your medicines first.'); end if;
  with pts as (select p.* from public.momentum_points p where p.user_id = uid and p.status = 'ok' and p.kind in ('task', 'dose')
                 and p.day between p_start and least(p_start + 6, today))
  select case p_id
    when 'streak7' then (select count(distinct day) from pts)
    when 'tasks25' then (select count(*) from pts where kind = 'task')
    when 'early5' then (select count(distinct day) from pts where kind = 'task' and (at at time zone 'Asia/Kolkata')::time < time '09:00')
    when 'move5' then (select count(distinct day) from pts where kind = 'task' and split_part(ref, ':', 2) in
      (select e ->> 'id' from jsonb_array_elements(coalesce(d -> 'tasks', '[]'::jsonb)) e where e ->> 'cat' = 'fitness'))
    when 'meds7' then (select count(*) from (select day from pts where kind = 'dose' group by day having count(*) >= sched) x)
  end into got;
  if got < need then return jsonb_build_object('ok', false, 'reason', 'Not done yet: ' || got || ' of ' || need || '.', 'got', got, 'need', need); end if;
  insert into public.momentum_points (user_id, day, kind, ref, label, pts, meta)
    values (uid, today, 'challenge', r, 'Challenge won: ' || title, bonus, jsonb_build_object('challenge', p_id, 'start', p_start));
  return jsonb_build_object('ok', true, 'pts', bonus) || public.momentum__bal(uid);
end $fn$;
revoke all on function public.momentum_challenge_claim(text, date) from public, anon;
grant execute on function public.momentum_challenge_claim(text, date) to authenticated;

-- Limited-time offers: points & rewards editors can add and end them ---------------
drop policy if exists "points editors manage offers" on public.momentum_rewards;
create policy "points editors manage offers" on public.momentum_rewards for all
  using (public.momentum_can('points', 2) and limited) with check (public.momentum_can('points', 2) and limited);

-- Referrals: share your code; when a friend joins with it and is active on 5 days,
-- you get 500 points (Rs 50) and they get 200. At most 10 paid referrals a month each.
create table if not exists public.momentum_ref_codes (
  user_id uuid primary key, code text not null unique, created_at timestamptz not null default now()
);
alter table public.momentum_ref_codes enable row level security;
drop policy if exists "people see own code" on public.momentum_ref_codes;
create policy "people see own code" on public.momentum_ref_codes for select using (user_id = auth.uid() or public.momentum_can('points', 1));
create table if not exists public.momentum_referrals (
  friend uuid primary key,                -- someone can join with a code only once
  referrer uuid not null, code text not null,
  created_at timestamptz not null default now(), rewarded_at timestamptz
);
create index if not exists momentum_referrals_referrer on public.momentum_referrals (referrer);
alter table public.momentum_referrals enable row level security;
drop policy if exists "people see own referrals" on public.momentum_referrals;
create policy "people see own referrals" on public.momentum_referrals for select
  using (referrer = auth.uid() or friend = auth.uid() or public.momentum_can('points', 1));
grant select on public.momentum_ref_codes, public.momentum_referrals to authenticated;

create or replace function public.momentum__settle_referrals(p_uid uuid) returns int
language plpgsql security definer set search_path = public as $fn$
declare r record; n int := 0; mstart timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in select * from public.momentum_referrals where (referrer = p_uid or friend = p_uid) and rewarded_at is null loop
    if (select count(distinct p.day) from public.momentum_points p where p.user_id = r.friend and p.status = 'ok' and p.kind in ('task', 'dose')) < 5 then continue; end if;
    if (select count(*) from public.momentum_referrals x where x.referrer = r.referrer and x.rewarded_at >= mstart) >= 10 then continue; end if;
    -- mark it paid first, so it can never be paid twice
    update public.momentum_referrals set rewarded_at = now() where friend = r.friend and rewarded_at is null;
    if not found then continue; end if;
    insert into public.momentum_points (user_id, day, kind, ref, label, pts, meta)
      values (r.referrer, today, 'referral', 'referral:' || r.friend, 'A friend joined with your code', 500, jsonb_build_object('friend', r.friend)),
             (r.friend, today, 'referral', 'welcome:' || r.friend, 'Welcome bonus from a friend''s code', 200, jsonb_build_object('referrer', r.referrer));
    n := n + 1;
  end loop;
  return n;
end $fn$;

-- My code (made on first use) and how my referrals are doing; also pays anything now due
create or replace function public.momentum_referral() returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare uid uuid := auth.uid(); c text; paid int;
begin
  if uid is null then return null; end if;
  for i in 1..6 loop
    begin
      insert into public.momentum_ref_codes (user_id, code) values (uid, 'MOMO' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 5)))
        on conflict (user_id) do nothing;
      exit;
    exception when unique_violation then null;  -- that code was taken: try another
    end;
  end loop;
  select code into c from public.momentum_ref_codes where user_id = uid;
  paid := public.momentum__settle_referrals(uid);
  return jsonb_build_object('code', c, 'paid_now', paid,
    'joined', (select count(*) from public.momentum_referrals where referrer = uid),
    'rewarded', (select count(*) from public.momentum_referrals where referrer = uid and rewarded_at is not null),
    'used', (select code from public.momentum_referrals where friend = uid),
    'welcome_paid', (select rewarded_at is not null from public.momentum_referrals where friend = uid),
    'can_use', not exists (select 1 from public.momentum_referrals where friend = uid)
      and coalesce((select created_at from auth.users where id = uid), now()) > now() - interval '14 days',
    'active_days', (select count(distinct p.day) from public.momentum_points p where p.user_id = uid and p.status = 'ok' and p.kind in ('task', 'dose')))
    || public.momentum__bal(uid);
end $fn$;

-- Join with a friend's code (new accounts, once)
create or replace function public.momentum_use_referral(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $fn$
declare uid uuid := auth.uid(); ref uuid; c text := upper(trim(coalesce(p_code, '')));
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'Log in first.'); end if;
  if exists (select 1 from public.momentum_referrals where friend = uid) then return jsonb_build_object('ok', false, 'reason', 'You''ve already used a friend''s code.'); end if;
  if coalesce((select created_at from auth.users where id = uid), now()) < now() - interval '14 days' then
    return jsonb_build_object('ok', false, 'reason', 'Friend codes work in your first 14 days.'); end if;
  select user_id into ref from public.momentum_ref_codes where code = c;
  if ref is null then return public.momentum__reject(uid, 'referral', c, 'That code doesn''t exist. Check it and try again.'); end if;
  if ref = uid then return jsonb_build_object('ok', false, 'reason', 'That''s your own code. Share it with friends instead!'); end if;
  if exists (select 1 from public.momentum_referrals where friend = ref and referrer = uid) then
    return jsonb_build_object('ok', false, 'reason', 'You invited this friend, so you can''t use their code.'); end if;
  insert into public.momentum_referrals (friend, referrer, code) values (uid, ref, c);
  perform public.momentum__settle_referrals(uid);
  return jsonb_build_object('ok', true) || public.momentum__bal(uid);
end $fn$;
revoke all on function public.momentum__settle_referrals(uuid) from public, anon, authenticated;
revoke all on function public.momentum_referral(), public.momentum_use_referral(text) from public, anon;
grant execute on function public.momentum_referral(), public.momentum_use_referral(text) to authenticated;

-- Support screenshots: people can attach a picture in a support chat. Private to them and the support team.
alter table public.momentum_ticket_msgs add column if not exists attachment text;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'momentum_msg_attachment_own') then
    alter table public.momentum_ticket_msgs add constraint momentum_msg_attachment_own check (attachment is null or attachment like (user_id::text || '/%'));
  end if;
end $c$;
insert into storage.buckets (id, name, public) values ('momentum-support', 'momentum-support', false) on conflict (id) do nothing;
drop policy if exists "people upload support screenshots" on storage.objects;
create policy "people upload support screenshots" on storage.objects for insert to authenticated
  with check (bucket_id = 'momentum-support' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "people and support see screenshots" on storage.objects;
create policy "people and support see screenshots" on storage.objects for select to authenticated
  using (bucket_id = 'momentum-support' and ((storage.foldername(name))[1] = auth.uid()::text or public.momentum_can('support', 1)));
drop policy if exists "people delete own screenshots" on storage.objects;
create policy "people delete own screenshots" on storage.objects for delete to authenticated
  using (bucket_id = 'momentum-support' and (storage.foldername(name))[1] = auth.uid()::text);
grant update (attachment) on public.momentum_ticket_msgs to service_role;

-- Make the API see the new tables straight away
notify pgrst, 'reload schema';`;

  boot();
})();
