/* Support inbox for the admin console: tickets people open in the app, answered live.
   Exposes window.MomentumSupport.mount(ctx) — admin.js passes its Supabase client and helpers. */
(function () {
  'use strict';
  const TOPICS = { app: 'Something isn\'t working', points: 'Points and rewards', meds: 'Medicines and reminders', account: 'Account and privacy', plan: 'Plans and payments', idea: 'Idea or feedback', other: 'Something else' };
  let C = null, tickets, err = '', filter = 'open', poll = null, cur = null, msgs = [], beepCtx = null;
  let typingSeen = { id: null, at: null }, typingUntil = 0, lastPing = 0;
  /** tell the person "MOMENTUM support is typing…" (at most every 3 seconds) */
  function typingPing() {
    if (!cur || cur.status === 'closed' || Date.now() - lastPing < 3000) return;
    lastPing = Date.now();
    C.sb.from('momentum_tickets').update({ admin_typing_at: new Date().toISOString() }).eq('id', cur.id).then(() => {}, () => {});
  }
  /** a desktop alert, when this tab isn't in front (needs "Desktop alerts" allowed) */
  function desktopAlert(title, body, id) {
    if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
    try { const n = new Notification(title, { body, tag: 'ticket-' + id }); n.onclick = () => { window.focus(); location.hash = '#/support/' + id; n.close(); }; } catch (e) { /* ignore */ }
  }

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
          desktopAlert(`💬 ${old ? 'New message' : 'New ticket'} · MOMENTUM support`, `${t.name || t.email}: ${t.subject}`, t.id);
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
        ${'Notification' in window && Notification.permission === 'default' ? '<button class="btn btn-sm" id="sup-notif" type="button">🔔 Desktop alerts</button>' : ''}
        <button class="btn btn-sm" id="sup-export-all" type="button">⬇ Export ${filter === 'all' ? 'all' : 'these'} (JSON)</button></div>
      <section class="card">${list.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Ticket</th><th>Person</th><th>Topic</th><th>Status</th><th>Handled by</th><th>Updated</th></tr></thead><tbody>${list.map(t => `<tr class="click" data-t="${t.id}"><td>${unread(t) ? '<span class="dot-new" title="Needs reply"></span>' : ''}</td><td class="wrap"><b>${C.esc(t.subject)}</b></td><td>${C.esc(t.name || '')}<div class="small dim mono">${C.esc(t.email || '')}</div></td><td class="small">${C.esc(TOPICS[t.category] || 'Other')}</td><td><span class="pill ${statusOf(t) === 'new' ? 'warn' : statusOf(t) === 'solved' ? 'ok' : ''}">${statusOf(t)}</span>${t.rating === 1 ? ' 👍' : t.rating === -1 ? ' 👎' : ''}</td><td class="small mono">${C.esc(t.solved_by || t.claimed_by || '—')}</td><td class="small">${C.ago(t.updated_at)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing here. 🎉</p>'}</section>`;
    main.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.f; inbox(); }));
    main.querySelectorAll('tr[data-t]').forEach(tr => tr.addEventListener('click', () => { location.hash = '#/support/' + tr.dataset.t; }));
    const nb = document.getElementById('sup-notif'); if (nb) nb.addEventListener('click', () => Notification.requestPermission().then(() => inbox()));
    document.getElementById('sup-export-all').addEventListener('click', () => exportTickets(list, `momentum-support-${filter}-${new Date().toISOString().slice(0, 10)}.json`));
  }

  /* ---------- one ticket, live ---------- */
  /* Quick replies, in the order a chat usually goes. Clicking one types it into the box, ready to edit. */
  const QUICK = [
    ['Start', [
      ['👋 Introduce myself', 'intro'],
      ['Thanks, looking into it', 'Thanks for writing in! I\'m looking into this now.'],
      ['Sorry about this', 'Sorry about the trouble. Let me check what happened.']]],
    ['Ask', [
      ['Screenshot?', 'Could you send a screenshot of what you see? Tap 📎 next to the message box.'],
      ['Which phone?', 'Which phone and browser are you using?'],
      ['Since when?', 'When did this start happening?'],
      ['Try reopening', 'Could you close the app, open it again, and check?']]],
    ['Fix', [
      ['Fixed, check again', 'That should be fixed now. Could you check again?'],
      ['Points added', 'I\'ve added the missing points to your account. They\'ll show the next time you open the app.'],
      ['Passed to the team', 'Thanks for the idea! I\'ve passed it to the team.'],
      ['Working on it', 'Our team is working on a fix. I\'ll update you here as soon as it\'s ready.']]],
    ['Wrap up', [
      ['Anything else?', 'Glad we could help! Is there anything else I can do for you?']]]
  ];
  const BYE = 'I\'m closing this ticket now. I hope we were able to help you today! This chat is now closed. If anything else comes up, start a new chat from Help & support. Take care 💚';

  /** The name an admin introduces themselves with (never shown unless they press "Introduce myself"). */
  const myName = () => ((C.me().user_metadata || {}).name || '').trim();
  async function askName() {
    const n = (prompt('What name should people see when you introduce yourself?', myName()) || '').trim().slice(0, 40);
    if (!n) return '';
    const { data, error } = await C.sb.auth.updateUser({ data: { name: n } });
    if (error) { C.toast('Name not saved: ' + error.message, true); return ''; }
    const me = C.me(); me.user_metadata = Object.assign({}, me.user_metadata, { name: n }, (data && data.user && data.user.user_metadata) || {});
    C.log(`support · display name set to ${n}`, 'ok');
    return n;
  }

  async function sendReply(body) {
    const { error } = await C.sb.from('momentum_ticket_msgs').insert({ ticket_id: cur.id, user_id: cur.user_id, from_admin: true, author: C.me().email, body });
    if (error) { C.toast('Not sent: ' + error.message, true); return false; }
    const now = new Date().toISOString();
    await C.sb.from('momentum_tickets').update({ updated_at: now, last_from: 'admin', admin_seen_at: now, claimed_by: cur.claimed_by || C.me().email }).eq('id', cur.id);
    C.log(`support · replied to ${cur.email}`, 'ok');
    notifyPhone();
    return true;
  }
  /** Tell the person's phone straight away (the server also checks every 5 minutes, as a backup). */
  function notifyPhone() {
    try {
      if (!C.sb.functions) return;
      C.sb.functions.invoke('momentum-push', { body: { kind: 'support' } })
        .then(r => {
          if (r && r.error) C.log(`support · phone notification not sent: ${r.error.message || r.error}. Run the Setup SQL again and redeploy momentum-push; the 5-minute check will retry.`, 'err');
          else if (r && r.data && r.data.supportSent) C.log(`support · phone notified (${r.data.supportSent})`, 'dim');
          else C.log('support · no phone to notify (notifications are off on their phone, or they already read it)', 'dim');
        })
        .catch(e => C.log(`support · phone notification failed: ${e.message || e}`, 'err'));
    } catch (e) { /* the 5-minute check will catch it */ }
  }
  async function setStatus(status) {
    const now = new Date().toISOString();
    await C.sb.from('momentum_tickets').update({ status, admin_seen_at: now, solved_by: C.me().email, solved_at: now }).eq('id', cur.id);
    await C.sb.from('momentum_admin_log').insert({ admin_email: C.me().email, user_id: cur.user_id, user_email: cur.email, action: 'support.solved', detail: { ticket: cur.id, subject: cur.subject } });
  }

  /* ---------- export: the whole conversation as JSON, for your records ---------- */
  function download(name, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  async function exportTickets(list, name) {
    const ids = list.map(t => t.id), out = [];
    for (const t of list) {
      const m = await C.sb.from('momentum_ticket_msgs').select('*').eq('ticket_id', t.id).order('at', { ascending: true });
      out.push(Object.assign({}, t, { messages: (m.data || []).map(x => ({ at: x.at, from: x.from_admin ? 'support' : 'person', author: x.author, body: x.body })) }));
    }
    const lg = await C.sb.from('momentum_admin_log').select('*').order('at', { ascending: true }).limit(2000);
    const history = (lg.data || []).filter(a => /^support\./.test(a.action) && a.detail && ids.includes(a.detail.ticket));
    download(name, { exported_at: new Date().toISOString(), exported_by: C.me().email, tickets: out, history });
    await C.sb.from('momentum_admin_log').insert({ admin_email: C.me().email, user_id: list.length === 1 ? list[0].user_id : null, user_email: list.length === 1 ? list[0].email : '(support)', action: 'support.exported', detail: { tickets: ids.length } });
    C.log(`support · exported ${ids.length} ticket${ids.length === 1 ? '' : 's'} as JSON`, 'ok');
  }

  async function ticket(id) {
    const main = document.getElementById('main');
    cur = (tickets || []).find(t => String(t.id) === String(id));
    if (!cur) { await load(); cur = (tickets || []).find(t => String(t.id) === String(id)); }
    if (!cur) { main.innerHTML = '<div class="crumbs"><a href="#/support">~/support</a>/?</div><p class="empty">Ticket not found.</p>'; return; }
    const u = C.userById(cur.user_id), closed = cur.status === 'closed';
    const rated = cur.rating === 1 ? '👍 They said this helped' : cur.rating === -1 ? '👎 They said this didn\'t help' : '';
    main.innerHTML = `<div class="crumbs"><a href="#/support">~/support</a>/${cur.id}</div>
      <div class="u-head"><div><h1>${C.esc(cur.subject)}</h1><div class="small muted">${C.esc(cur.name || '')} · <span class="mono">${C.esc(cur.email || '')}</span> · ${C.esc(TOPICS[cur.category] || 'Other')} · opened ${C.fmtTime(cur.created_at)}${cur.claimed_by ? ' · handled by ' + C.esc(cur.claimed_by) : ''}</div></div>
        <div class="acts">${u ? `<a class="btn" href="#/user/${u.id}">Open profile</a>` : ''}<button class="btn" id="sup-export" type="button">⬇ Export JSON</button>${closed ? '' : '<button class="btn" id="sup-toggle" type="button">✓ Mark solved</button>'}</div></div>
      ${closed ? `<div class="solved-banner" role="status"><span class="sb-ic" aria-hidden="true">✅</span><div><b>This ticket is solved</b><p>Solved${cur.solved_by ? ' by ' + C.esc(cur.solved_by) : ''}${cur.solved_at ? ' on ' + C.fmtTime(cur.solved_at) : ''}.${rated ? ' ' + rated + '.' : ''}</p><p><b>Closed chats can't be reopened.</b> If they need more help, they start a new chat.</p></div></div>` : (rated ? `<p class="small">${rated}</p>` : '')}
      <section class="card sup-card"><div class="thread" id="thread"></div><p class="sup-typing" id="sup-typing" aria-live="polite" hidden></p>
        ${closed ? '<p class="small dim" style="padding:0 16px 12px">🔒 Read only: this chat is closed.</p>' : ''}
        <div class="quick-groups">${QUICK.map(([g, items]) => `<div class="qg"><span class="qg-h">${g}</span>${items.map(([label, text]) => `<button class="btn btn-sm${text === 'intro' ? ' btn-intro' : ''}" type="button" data-q="${C.esc(text)}" title="${C.esc(text === 'intro' ? 'Hi, I\'m ' + (myName() || 'your name') + ' from the MOMENTUM team…' : text)}">${C.esc(label)}</button>`).join('')}${g === 'Wrap up' ? '<button class="btn btn-sm btn-bye" type="button" id="sup-bye">✅ Close with a goodbye</button>' : ''}</div>`).join('')}</div>
        <form id="reply" class="reply"><textarea id="reply-text" rows="3" placeholder="Write a reply… (Enter to send, Shift+Enter for a new line)"></textarea><button class="btn btn-primary" type="submit">Send reply</button></form>
        <p class="small dim sup-foot"><span id="live">● live</span> · People see replies from <b>MOMENTUM support</b>. Your name only shows if you introduce yourself${myName() ? ` (as <b>${C.esc(myName())}</b>, <a href="#" id="sup-name">change</a>)` : ' (<a href="#" id="sup-name">set your name</a>)'}.</p></section>`;
    document.getElementById('sup-export').addEventListener('click', () => exportTickets([cur], `momentum-ticket-${cur.id}.json`));
    if (closed) { main.querySelectorAll('.quick-groups, #reply, .sup-foot').forEach(el => el.remove()); msgs = []; await loadMsgs(); return; }
    if (C.canEdit && !C.canEdit()) {
      main.querySelectorAll('.quick-groups, #reply, #sup-toggle, .sup-foot').forEach(el => el.remove());
      main.querySelector('.sup-card').insertAdjacentHTML('beforeend', '<p class="small dim" style="padding:0 16px 12px">👁 View only: your role can read tickets but not reply.</p>');
      msgs = []; await loadMsgs(); return;
    }
    msgs = []; await loadMsgs();
    const box = document.getElementById('reply-text');
    box.addEventListener('input', () => { if (box.value.trim()) typingPing(); });
    const put = text => { box.value = (box.value.trim() ? box.value.trim() + ' ' : '') + text; box.focus(); box.setSelectionRange(box.value.length, box.value.length); };
    main.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', async () => {
      if (b.dataset.q !== 'intro') return put(b.dataset.q);
      const n = myName() || await askName(); if (!n) return;
      put(`Hi ${(cur.name || '').split(' ')[0] || 'there'}, I'm ${n} from the MOMENTUM team. I'll be helping you today.`);
    }));
    const nameLink = document.getElementById('sup-name');
    if (nameLink) nameLink.addEventListener('click', async e => { e.preventDefault(); if (await askName()) ticket(cur.id); });
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); document.getElementById('reply').requestSubmit(); } });
    document.getElementById('reply').addEventListener('submit', async e => {
      e.preventDefault();
      const body = box.value.trim(); if (!body) return;
      box.value = '';
      if (!(await sendReply(body))) { box.value = body; return; }
      await load(); await loadMsgs();
    });
    document.getElementById('sup-bye').addEventListener('click', async () => {
      if (!confirm('Send a goodbye message and mark this ticket as solved?')) return;
      if (!(await sendReply(BYE))) return;
      await setStatus('closed');
      C.toast('Goodbye sent and ticket solved. 👋'); await load(); ticket(cur.id);
    });
    document.getElementById('sup-toggle').addEventListener('click', async () => {
      if (!confirm('Mark this ticket as solved? It closes for good: neither side can write in it again.')) return;
      await setStatus('closed');
      C.toast('Marked as solved and closed.'); await load(); ticket(cur.id);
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
      th.innerHTML = msgs.map(m => `<div class="msg ${m.from_admin ? 'me' : 'them'}"><span class="who">${m.from_admin ? ((m.author || '') === C.me().email ? 'You' : C.esc(m.author || 'Support')) + ' · seen as MOMENTUM support' : C.esc(cur.name || cur.email)}</span>${m.attachment ? `<a class="shot" target="_blank" rel="noopener" data-shot="${C.esc(m.attachment)}"><img alt="Screenshot from ${C.esc(cur.name || cur.email)}"></a>` : ''}<p>${C.esc(m.body).replace(/\n/g, '<br>')}</p><span class="small dim">${C.fmtTime(m.at)}</span></div>`).join('') || '<p class="empty">No messages yet.</p>';
      // screenshots are private: show them with a link that works for an hour
      th.querySelectorAll('a[data-shot]').forEach(async a => {
        const { data } = await C.sb.storage.from('momentum-support').createSignedUrl(a.dataset.shot, 3600);
        if (data && data.signedUrl) { a.href = data.signedUrl; a.querySelector('img').src = data.signedUrl; }
        else a.replaceWith(Object.assign(document.createElement('span'), { className: 'small dim', textContent: '(screenshot no longer available)' }));
      });
      th.scrollTop = th.scrollHeight;
      if (grewFromUser) { beep(); desktopAlert(`💬 ${cur.name || cur.email}`, fresh[fresh.length - 1].body.slice(0, 120), cur.id); typingUntil = 0; }
    }
    const t = (await C.sb.from('momentum_tickets').select('*').eq('id', cur.id).maybeSingle()).data;
    if (t) {
      const was = cur && cur.status;
      cur = t;
      // "typing…": shown for a few seconds whenever the person's typing mark changes (no clocks compared)
      const tk = t.user_typing_at;
      if (tk && typingSeen.id === t.id && typingSeen.at !== null && tk !== typingSeen.at) typingUntil = Date.now() + 7000;
      typingSeen = { id: t.id, at: tk || '' };
      const ty = document.getElementById('sup-typing');
      if (ty) { const on = t.status !== 'closed' && Date.now() < typingUntil; ty.hidden = !on; ty.textContent = on ? `${(t.name || 'They').split(' ')[0]} is typing…` : ''; }
      if (unread(t) && !document.hidden) { await C.sb.from('momentum_tickets').update({ admin_seen_at: new Date().toISOString() }).eq('id', cur.id); load(); }
      // the person reopened it by writing (or another admin solved it): show the right banner and buttons
      if (was && was !== t.status) {
        const box = document.getElementById('reply-text'), draft = box ? box.value : '';
        await load(); await ticket(cur.id);
        const nb = document.getElementById('reply-text'); if (nb && draft) nb.value = draft;
        C.toast('This ticket was marked solved.');
      }
    }
  }

  window.MomentumSupport = {
    mount(ctx) { C = ctx; load(); setInterval(() => { load().then(() => { if (!document.hidden && (location.hash || '').startsWith('#/support') && !cur && !location.hash.split('/')[2]) inbox(); }); }, 15000); },
    load, unread,
    page(route) { clearInterval(poll); if (route[1]) ticket(route[1]); else { cur = null; load().then(inbox); inbox(); } },
    forUser(uid) { return (tickets || []).filter(t => t.user_id === uid); },
    get tickets() { return tickets; }
  };
})();
