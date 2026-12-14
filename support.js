/* Support inbox for the admin console: tickets people open in the app, answered live.
   Exposes window.MomentumSupport.mount(ctx) — admin.js passes its Supabase client and helpers. */
(function () {
  'use strict';
  const TOPICS = { app: 'Something isn\'t working', points: 'Points and rewards', meds: 'Medicines and reminders', account: 'Account and privacy', plan: 'Plans and payments', idea: 'Idea or feedback', other: 'Something else' };
  const QUICK = ['Thanks for writing in! Looking into this now.', 'Could you send a screenshot of what you see?', 'That should be fixed now. Can you check again?', 'I\'ve added the points to your account.', 'Glad we could help! Anything else?'];
  let C = null, tickets, err = '', filter = 'open', poll = null, cur = null, msgs = [], beepCtx = null;

  const unread = t => t.last_from === 'user' && (!t.admin_seen_at || new Date(t.updated_at) > new Date(t.admin_seen_at));
  const statusOf = t => t.status === 'closed' ? 'solved' : unread(t) ? 'new' : t.last_from === 'admin' ? 'answered' : 'waiting';

  function beep() {
    try {
      beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
      [880, 1320].forEach((f, i) => { const o = beepCtx.createOscillator(), g = beepCtx.createGain(); o.frequency.value = f; g.gain.setValueAtTime(.0001, beepCtx.currentTime + i * .09); g.gain.exponentialRampToValueAtTime(.12, beepCtx.currentTime + i * .09 + .01); g.gain.exponentialRampToValueAtTime(.0001, beepCtx.currentTime + i * .09 + .25); o.connect(g); g.connect(beepCtx.destination); o.start(beepCtx.currentTime + i * .09); o.stop(beepCtx.currentTime + i * .09 + .3); });
    } catch (e) { /* no audio */ }
  }

  async function load() {
    const { data, error } = await C.sb.from('momentum_tickets').select('*').order('updated_at', { ascending: false });
    const before = tickets;
    tickets = error ? null : (data || []); err = error ? error.message : '';
    if (tickets) {
      const n = tickets.filter(unread).length, el = document.getElementById('n-support');
      if (el) { el.textContent = n || ''; el.classList.toggle('hot', n > 0); }
      // tell the admin about new tickets and new messages
      if (before) tickets.filter(t => unread(t) && !(cur && cur.id === t.id)).forEach(t => {
        const old = before.find(b => b.id === t.id);
        if (!old || old.updated_at !== t.updated_at) {
          C.toast(`💬 ${old ? 'New message' : 'New ticket'} from ${t.name || t.email}: ${t.subject}`); C.log(`support · ${old ? 'message' : 'new ticket'} from ${t.email}: ${t.subject}`, 'ok'); beep();
          if ('Notification' in window && Notification.permission === 'granted' && document.hidden) { try { new Notification('MOMENTUM support', { body: `${t.name || t.email}: ${t.subject}` }); } catch (e) { /* ignore */ } }
        }
      });
    }
    return tickets;
  }

  /* ---------- inbox ---------- */
  function inbox() {
    const main = document.getElementById('main');
    if (tickets === undefined) { main.innerHTML = '<div class="crumbs">~/support</div><h1>Support</h1><p class="empty">Loading…</p>'; return; }
    if (tickets === null) { main.innerHTML = `<div class="crumbs">~/support</div><h1>Support</h1><p class="empty">The support tables aren't set up yet. Run the SQL on <a href="#/setup">Setup</a>.</p><p class="small dim mono">${C.esc(err)}</p>`; return; }
    const counts = { open: tickets.filter(t => t.status !== 'closed').length, new: tickets.filter(unread).length, solved: tickets.filter(t => t.status === 'closed').length, all: tickets.length };
    const list = tickets.filter(t => filter === 'all' || (filter === 'open' ? t.status !== 'closed' : filter === 'new' ? unread(t) : t.status === 'closed'));
    main.innerHTML = `<div class="crumbs">~/support</div><h1>Support</h1><p class="muted">Tickets people open in the app (Account → Help &amp; support). New messages show up here within seconds; reply and they see it live.</p>
      <div class="toolbar" style="margin:12px 0">${[['new', 'Needs reply'], ['open', 'Open'], ['solved', 'Solved'], ['all', 'All']].map(([k, l]) => `<button class="btn btn-sm${filter === k ? ' btn-primary' : ''}" data-f="${k}" type="button">${l} <span class="dim">${counts[k]}</span></button>`).join('')}
        ${'Notification' in window && Notification.permission === 'default' ? '<button class="btn btn-sm" id="sup-notif" type="button">🔔 Desktop alerts</button>' : ''}</div>
      <section class="card">${list.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Ticket</th><th>Person</th><th>Topic</th><th>Status</th><th>Handled by</th><th>Updated</th></tr></thead><tbody>${list.map(t => `<tr class="click" data-t="${t.id}"><td>${unread(t) ? '<span class="dot-new" title="Needs reply"></span>' : ''}</td><td class="wrap"><b>${C.esc(t.subject)}</b></td><td>${C.esc(t.name || '')}<div class="small dim mono">${C.esc(t.email || '')}</div></td><td class="small">${C.esc(TOPICS[t.category] || 'Other')}</td><td><span class="pill ${statusOf(t) === 'new' ? 'warn' : statusOf(t) === 'solved' ? 'ok' : ''}">${statusOf(t)}</span></td><td class="small mono">${C.esc(t.solved_by || t.claimed_by || '—')}</td><td class="small">${C.ago(t.updated_at)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing here. 🎉</p>'}</section>`;
    main.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; inbox(); }));
    main.querySelectorAll('tr[data-t]').forEach(tr => tr.addEventListener('click', () => { location.hash = '#/support/' + tr.dataset.t; }));
    const nb = document.getElementById('sup-notif'); if (nb) nb.addEventListener('click', () => Notification.requestPermission().then(() => inbox()));
  }

  /* ---------- one ticket, live ---------- */
  async function ticket(id) {
    const main = document.getElementById('main');
    cur = (tickets || []).find(t => String(t.id) === String(id));
    if (!cur) { await load(); cur = (tickets || []).find(t => String(t.id) === String(id)); }
    if (!cur) { main.innerHTML = '<div class="crumbs"><a href="#/support">~/support</a>/?</div><p class="empty">Ticket not found.</p>'; return; }
    const u = C.userById(cur.user_id);
    main.innerHTML = `<div class="crumbs"><a href="#/support">~/support</a>/${cur.id}</div>
      <div class="u-head"><div><h1>${C.esc(cur.subject)}</h1><div class="small muted">${C.esc(cur.name || '')} · <span class="mono">${C.esc(cur.email || '')}</span> · ${C.esc(TOPICS[cur.category] || 'Other')} · opened ${C.fmtTime(cur.created_at)}${cur.claimed_by ? ' · handled by ' + C.esc(cur.claimed_by) : ''}${cur.solved_by ? ' · solved by ' + C.esc(cur.solved_by) : ''}</div></div>
        <div class="acts">${u ? `<a class="btn" href="#/user/${u.id}">Open profile</a>` : ''}<button class="btn" id="sup-toggle" type="button">${cur.status === 'closed' ? 'Reopen' : '✓ Mark solved'}</button></div></div>
      <section class="card sup-card"><div class="thread" id="thread"></div>
        <div class="quick">${QUICK.map(q => `<button class="btn btn-sm" type="button" data-q="${C.esc(q)}">${C.esc(q.length > 34 ? q.slice(0, 32) + '…' : q)}</button>`).join('')}</div>
        <form id="reply" class="reply"><textarea id="reply-text" rows="3" placeholder="Write a reply… (Enter to send, Shift+Enter for a new line)"></textarea><button class="btn btn-primary" type="submit">Send reply</button></form>
        <p class="small dim" id="live">● live</p></section>`;
    msgs = []; await loadMsgs();
    main.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => { const t = document.getElementById('reply-text'); t.value = (t.value ? t.value + ' ' : '') + b.dataset.q; t.focus(); }));
    document.getElementById('reply-text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); document.getElementById('reply').requestSubmit(); } });
    document.getElementById('reply').addEventListener('submit', async e => {
      e.preventDefault();
      const body = document.getElementById('reply-text').value.trim(); if (!body) return;
      document.getElementById('reply-text').value = '';
      const { error } = await C.sb.from('momentum_ticket_msgs').insert({ ticket_id: cur.id, user_id: cur.user_id, from_admin: true, author: C.me().email, body });
      if (error) { C.toast('Not sent: ' + error.message, true); document.getElementById('reply-text').value = body; return; }
      const now = new Date().toISOString();
      await C.sb.from('momentum_tickets').update({ updated_at: now, last_from: 'admin', admin_seen_at: now, status: cur.status === 'closed' ? 'open' : cur.status, claimed_by: cur.claimed_by || C.me().email }).eq('id', cur.id);
      C.log(`support · replied to ${cur.email}`, 'ok');
      await loadMsgs(); await load();
    });
    document.getElementById('sup-toggle').addEventListener('click', async () => {
      const status = cur.status === 'closed' ? 'open' : 'closed';
      const now = new Date().toISOString();
      await C.sb.from('momentum_tickets').update(status === 'closed' ? { status, admin_seen_at: now, solved_by: C.me().email, solved_at: now } : { status, admin_seen_at: now, solved_by: null, solved_at: null }).eq('id', cur.id);
      await C.sb.from('momentum_admin_log').insert({ admin_email: C.me().email, user_id: cur.user_id, user_email: cur.email, action: status === 'closed' ? 'support.solved' : 'support.reopened', detail: { ticket: cur.id, subject: cur.subject } });
      C.toast(status === 'closed' ? 'Marked as solved.' : 'Reopened.'); await load(); ticket(cur.id);
    });
    clearInterval(poll); poll = setInterval(() => { if (!document.getElementById('thread')) { clearInterval(poll); cur = null; return; } loadMsgs(); }, 4000);
  }
  async function loadMsgs() {
    if (!cur) return;
    const { data } = await C.sb.from('momentum_ticket_msgs').select('*').eq('ticket_id', cur.id).order('at', { ascending: true });
    const fresh = data || [], th = document.getElementById('thread'); if (!th) return;
    if (fresh.length !== msgs.length) {
      const grewFromUser = msgs.length && fresh.length > msgs.length && !fresh[fresh.length - 1].from_admin;
      msgs = fresh;
      th.innerHTML = msgs.map(m => `<div class="msg ${m.from_admin ? 'me' : 'them'}"><span class="who">${m.from_admin ? ((m.author || '') === C.me().email ? 'You' : C.esc(m.author || 'Support')) : C.esc(cur.name || cur.email)}</span><p>${C.esc(m.body).replace(/\n/g, '<br>')}</p><span class="small dim">${C.fmtTime(m.at)}</span></div>`).join('') || '<p class="empty">No messages yet.</p>';
      th.scrollTop = th.scrollHeight;
      if (grewFromUser) beep();
    }
    const t = (await C.sb.from('momentum_tickets').select('*').eq('id', cur.id).maybeSingle()).data;
    if (t) { cur = t; if (unread(t)) { await C.sb.from('momentum_tickets').update({ admin_seen_at: new Date().toISOString() }).eq('id', cur.id); load(); } }
  }

  window.MomentumSupport = {
    mount(ctx) { C = ctx; load(); setInterval(() => { if (!document.hidden) load().then(() => { if ((location.hash || '').startsWith('#/support') && !cur && !location.hash.split('/')[2]) inbox(); }); }, 15000); },
    load, unread,
    page(route) { clearInterval(poll); if (route[1]) ticket(route[1]); else { cur = null; load().then(inbox); inbox(); } },
    forUser(uid) { return (tickets || []).filter(t => t.user_id === uid); },
    get tickets() { return tickets; }
  };
})();
