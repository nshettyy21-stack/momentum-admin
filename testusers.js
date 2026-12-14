/* Test users for trying the admin console. Ten realistic people simulated day by day with the app's own
   rules (task 10/20/35 pts, dose 10 pts, Plus 1.5×, 8 paid tasks a day). Every row is marked
   data.testUser = true, uses an @example.com address (reserved, never a real inbox), and is shown with a
   TEST label in the console. "Remove test users" on the Setup page deletes them all. */
(function () {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const daysAgo = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; };
  const monthKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1);
  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  const T = (id, title, cat, size, repeat, time, tiny) => ({ id, title, cat, size, repeat, time, tiny });
  const PEOPLE = [
    { id: '7e57a001-0000-4000-8000-000000000001', first: 'Aarav', last: 'Mehta', plan: 'basic', joined: 52, trend: 'steady', p: 0.82, lang: 'en', goals: ['fitness', 'study'],
      avatar: { skin: 2, hairStyle: 'short', hairColor: '#1E1510', top: 'hoodie', topColor: '#2F6FED', bottom: 'jeans', bottomColor: '#2B3040' },
      tasks: [T('t1', 'Morning push-ups', 'fitness', 's', 'daily', '07:00', 'Just 5'), T('t2', 'Study for 45 minutes', 'mind', 'l', 'weekdays', '18:00', 'Open the notes'), T('t3', 'Drink 8 glasses of water', 'health', 's', 'daily', '', 'One glass now'), T('t4', 'Gym', 'fitness', 'l', 'weekdays', '19:30', 'Put on your shoes')], meds: [], rewards: ['gym', 'cafe'] },
    { id: '7e57a001-0000-4000-8000-000000000002', first: 'Kavya', last: 'Nair', plan: 'plus', joined: 46, trend: 'steady', p: 0.93, lang: 'en', goals: ['sleep', 'routine'],
      avatar: { skin: 3, hairStyle: 'long', hairColor: '#2A1A12', top: 'kurta', topColor: '#C2417A', bottom: 'cargo', bottomColor: '#3A2F45' },
      tasks: [T('t1', 'Phone away by 10:30 pm', 'routine', 's', 'daily', '22:30', 'Put it on the charger'), T('t2', 'Yoga, 20 minutes', 'fitness', 'm', 'daily', '06:45', 'Roll out the mat'), T('t3', 'Journal 3 lines', 'mind', 's', 'daily', '22:00', 'Write one line'), T('t4', 'Meal prep for tomorrow', 'chore', 'm', 'weekdays', '20:00', 'Chop one vegetable')],
      meds: [{ id: 'm1', name: 'Vitamin D3', dose: '1 capsule', times: ['09:00'], note: 'With breakfast' }], rewards: ['cash50', 'dine', 'bowl'] },
    { id: '7e57a001-0000-4000-8000-000000000003', first: 'Rohan', last: 'Gupta', plan: 'plus', joined: 41, trend: 'steady', p: 0.88, lang: 'en', goals: ['medicines', 'health'], caregiver: { name: 'Neha Gupta', phone: '+91 98XXX 12345', alerts: true, alertAfter: 2, consent: true },
      avatar: { skin: 2, hairStyle: 'short', hairColor: '#8A8A8A', top: 'shirt', topColor: '#3E7C59', bottom: 'cargo', bottomColor: '#2B3040' },
      tasks: [T('t1', 'Evening walk, 20 minutes', 'fitness', 'm', 'daily', '18:30', 'Walk to the gate'), T('t2', 'Check blood sugar', 'health', 's', 'daily', '07:30', 'Get the meter out')],
      meds: [{ id: 'm1', name: 'Amlodipine 5 mg', dose: '1 tablet', times: ['08:00'], note: 'For blood pressure' }, { id: 'm2', name: 'Metformin 500 mg', dose: '1 tablet', times: ['08:30', '20:30'], note: 'After food' }], rewards: ['thali', 'grocery'] },
    { id: '7e57a001-0000-4000-8000-000000000004', first: 'Sunita', last: 'Sharma', plan: 'basic', joined: 38, trend: 'steady', p: 0.78, lang: 'hi', goals: ['medicines'], caregiver: { name: 'Amit Sharma', phone: '+91 97XXX 54321', alerts: true, alertAfter: 2, consent: true },
      avatar: { skin: 2, hairStyle: 'bun', hairColor: '#6E6E6E', top: 'kurta', topColor: '#E0A526', bottom: 'skirt', bottomColor: '#7A3B2E' },
      tasks: [T('t1', 'Morning prayer and stretch', 'routine', 's', 'daily', '06:00', 'Stand and breathe'), T('t2', 'Call Amit', 'routine', 's', 'daily', '19:00', 'Just say hello')],
      meds: [{ id: 'm1', name: 'Levothyroxine 50 mcg', dose: '1 tablet', times: ['06:30'], note: 'Empty stomach' }, { id: 'm2', name: 'Calcium + D3', dose: '1 tablet', times: ['13:30'], note: 'After lunch' }], rewards: ['grocery'] },
    { id: '7e57a001-0000-4000-8000-000000000005', first: 'Arjun', last: 'Reddy', plan: 'basic', joined: 36, trend: 'fading', p: 0.85, quitAfter: 25, lang: 'en', goals: ['fitness'],
      avatar: { skin: 3, hairStyle: 'curly', hairColor: '#120C08', top: 'tee', topColor: '#222222', bottom: 'shorts', bottomColor: '#444B5A' },
      tasks: [T('t1', 'Run 3 km', 'fitness', 'l', 'daily', '06:30', 'Run to the corner'), T('t2', 'Protein breakfast', 'health', 's', 'daily', '08:00', 'Boil two eggs'), T('t3', 'Stretch before bed', 'fitness', 's', 'daily', '22:30', 'One stretch')], meds: [], rewards: ['gym'] },
    { id: '7e57a001-0000-4000-8000-000000000006', first: 'Meera', last: 'Joshi', plan: 'basic', joined: 3, trend: 'new', p: 0.95, lang: 'en', goals: ['routine', 'study'],
      avatar: { skin: 1, hairStyle: 'ponytail', hairColor: '#3B2414', top: 'tee', topColor: '#F2B8C6', bottom: 'jeans', bottomColor: '#4A5878' },
      tasks: [T('t1', 'Make the bed', 'chore', 's', 'daily', '08:00', 'Pull up the sheet'), T('t2', 'Revise class notes', 'mind', 'm', 'weekdays', '17:30', 'Read one page'), T('t3', 'Water the plants', 'chore', 's', 'daily', '09:00', 'Fill the can')], meds: [], rewards: [] },
    { id: '7e57a001-0000-4000-8000-000000000007', first: 'Imran', last: 'Qureshi', plan: 'plus', joined: 30, trend: 'steady', p: 0.7, lang: 'en', goals: ['work', 'medicines'],
      avatar: { skin: 3, hairStyle: 'short', hairColor: '#1A1410', top: 'shirt', topColor: '#5A6B7A', bottom: 'cargo', bottomColor: '#1F2430', extra: 'watch', eyes: 'glasses' },
      tasks: [T('t1', 'Plan the day in 3 lines', 'routine', 's', 'weekdays', '09:15', 'Write one line'), T('t2', 'Inbox to zero', 'chore', 'm', 'weekdays', '17:00', 'Answer one email'), T('t3', '10-minute walk after lunch', 'fitness', 's', 'daily', '14:00', 'Step outside')],
      meds: [{ id: 'm1', name: 'Telmisartan 40 mg', dose: '1 tablet', times: ['09:00'], note: '' }], rewards: ['cash25', 'movie'] },
    { id: '7e57a001-0000-4000-8000-000000000008', first: 'Ananya', last: 'Das', plan: 'basic', joined: 50, trend: 'churned', p: 0.75, quitAfter: 9, lang: 'en', goals: ['routine'],
      avatar: { skin: 2, hairStyle: 'long', hairColor: '#21150E', top: 'tee', topColor: '#7FB069', bottom: 'jeans', bottomColor: '#2B3040' },
      tasks: [T('t1', 'Pack school bags', 'chore', 's', 'weekdays', '21:00', 'Put the bottles in'), T('t2', '15 minutes for me', 'mind', 's', 'daily', '22:00', 'Sit with tea'), T('t3', 'Pay the electricity bill', 'chore', 'l', 'once', '', 'Open the app')], meds: [], rewards: [] },
    { id: '7e57a001-0000-4000-8000-000000000009', first: 'Vikram', last: 'Singh', plan: 'basic', joined: 44, trend: 'weekdays', p: 0.72, lang: 'hi', goals: ['health', 'medicines'],
      avatar: { skin: 2, hairStyle: 'short', hairColor: '#2E2E2E', top: 'jersey', topColor: '#1F4E79', bottom: 'cargo', bottomColor: '#3A3A3A', eyes: 'glasses' },
      tasks: [T('t1', 'Climb stairs instead of lift', 'fitness', 's', 'weekdays', '10:00', 'One floor'), T('t2', 'No sugar in tea', 'health', 's', 'daily', '', 'Half a spoon'), T('t3', 'Read the newspaper', 'mind', 's', 'daily', '07:30', 'One article')],
      meds: [{ id: 'm1', name: 'Atorvastatin 10 mg', dose: '1 tablet', times: ['21:30'], note: 'At night' }], rewards: ['thali'] },
    { id: '7e57a001-0000-4000-8000-000000000010', first: 'Fatima', last: 'Shaikh', plan: 'plus', joined: 21, trend: 'rising', p: 0.9, upgradedAfter: 12, lang: 'en', goals: ['fitness', 'sleep'],
      avatar: { skin: 2, hairStyle: 'long', hairColor: '#20140D', top: 'kurta', topColor: '#2E8B8B', bottom: 'cargo', bottomColor: '#2B3040', extra: 'dupatta' },
      tasks: [T('t1', 'Dance workout, 15 minutes', 'fitness', 'm', 'daily', '07:15', 'One song'), T('t2', 'Lights out by 11 pm', 'routine', 's', 'daily', '23:00', 'Dim the lights'), T('t3', 'Drink water after waking', 'health', 's', 'daily', '06:45', 'Fill the glass'), T('t4', 'Read 10 pages', 'mind', 's', 'daily', '22:15', 'One page')],
      meds: [{ id: 'm1', name: 'Iron + folic acid', dose: '1 tablet', times: ['13:00'], note: 'After lunch' }], rewards: ['bowl', 'cash25'] }
  ];
  const REWARDS = { gym: ['Fitness partners', 'Free gym day pass', 250, 150], cafe: ['Partner cafés', '20% off, up to ₹100', 150, 100], cash25: ['Google Pay (UPI)', '₹25 cashback', 250, 25], cash50: ['Google Pay (UPI)', '₹50 cashback', 480, 50], dine: ['Premium restaurants', '₹200 off a dinner for two', 450, 200], bowl: ['Salad & bowl partners', '₹75 off a healthy meal', 200, 75], thali: ['Partner restaurants', '₹60 off a lunch thali', 170, 60], grocery: ['Grocery partners', '₹50 off fresh groceries', 180, 50], movie: ['Cinema partners', '₹100 off a movie ticket', 300, 100] };
  const TP = { s: 10, m: 20, l: 35 };
  const at = (d, hm, r) => { const [h, m] = (hm || '12:00').split(':').map(Number); const x = new Date(d); x.setHours(h, m + Math.floor(r() * 25) - 5, Math.floor(r() * 60), 0); return x.getTime(); };

  function make(p, idx) {
    const r = rng(idx * 7919 + 17), now = new Date(), nowHM = now.getHours() * 60 + now.getMinutes();
    const meds = p.meds.map(m => Object.assign({ addedOn: dayKey(daysAgo(p.joined)), paused: false }, m, typeof m.stock === 'number' ? {} : (r() < 0.4 ? { stock: 3 + Math.floor(r() * 25) } : {})));
    const tasks = p.tasks.map(t => Object.assign({ createdOn: dayKey(daysAgo(p.joined)) }, t, t.repeat === 'once' ? { date: dayKey(daysAgo(p.joined - 2)) } : {}));
    const log = {}, history = [], redemptions = [], badges = {};
    let points = 0, lifetime = 0, lastActive = null, streak = 0, best = 0, mult = p.plan === 'plus' && !p.upgradedAfter ? 1.5 : 1;
    const earn = (pts, label, when, day) => { pts = Math.round(pts * mult); points += pts; lifetime += pts; history.push({ day, at: when, label, pts, kind: 'earn' }); return pts; };
    for (let i = p.joined; i >= 0; i--) {
      const d = daysAgo(i), k = dayKey(d), age = p.joined - i, wd = d.getDay(), isToday = i === 0;
      if (p.upgradedAfter && age === p.upgradedAfter) mult = 1.5;
      let prob = p.p;
      if (p.trend === 'fading') prob = age < 14 ? p.p : age < p.quitAfter ? p.p * (1 - (age - 14) / (p.quitAfter - 14)) * 0.8 : 0;
      if (p.trend === 'churned') prob = age < p.quitAfter ? p.p : 0;
      if (p.trend === 'rising') prob = Math.min(0.97, 0.45 + age * 0.03);
      if (p.trend === 'weekdays') prob = wd >= 1 && wd <= 5 ? 0.85 : 0.3;
      if (!(r() < prob)) { streak = 0; continue; }
      const l = { tasks: {}, doses: {}, earnedTasks: 0, taskPts: {}, dosePts: {} };
      if (r() < 0.04 && !isToday) { l.rest = true; log[k] = l; lastActive = at(d, '10:00', r); streak++; best = Math.max(best, streak); continue; }
      tasks.filter(t => t.repeat === 'daily' || (t.repeat === 'weekdays' && wd >= 1 && wd <= 5) || (t.repeat === 'once' && t.date === k)).forEach(t => {
        if (isToday && t.time && (+t.time.slice(0, 2) * 60 + +t.time.slice(3)) > nowHM - 20) return;
        if (r() < 0.78) { l.tasks[t.id] = 'done'; const when = at(d, t.time || '13:00', r); l.taskPts[t.id] = l.earnedTasks < 8 ? earn(TP[t.size], t.title, when, k) : 0; l.earnedTasks++; lastActive = Math.max(lastActive || 0, when); }
      });
      meds.forEach(m => m.times.forEach(tm => {
        if (isToday && (+tm.slice(0, 2) * 60 + +tm.slice(3)) > nowHM - 10) return;
        const key = m.id + '@' + tm, x = r();
        if (x < 0.9) { l.doses[key] = 'taken'; const when = at(d, tm, r); l.dosePts[key] = age > 0 ? earn(10, `${m.name} (${tm})`, when, k) : 0; lastActive = Math.max(lastActive || 0, when); if (typeof m.stock === 'number' && m.stock > 0 && i < 10) m.stock = Math.max(0, m.stock); }
        else if (x < 0.97) l.doses[key] = 'skipped:' + (r() < 0.7 ? 'forgot' : 'out');
      }));
      const active = Object.keys(l.tasks).length || Object.values(l.doses).includes('taken');
      if (!active) { streak = 0; continue; }
      log[k] = l; streak++; best = Math.max(best, streak);
      if (!badges.first && Object.keys(l.tasks).length) badges.first = k;
      if (!badges.streak3 && best >= 3) badges.streak3 = k;
      if (!badges.streak7 && best >= 7) badges.streak7 = k;
      if (!badges.streak30 && best >= 30) badges.streak30 = k;
      if (Object.keys(l.tasks).length >= Math.min(3, tasks.length) && r() < 0.9) { const pts = [5, 10, 10, 15, 20, 30][Math.floor(r() * 6)]; l.scratch = { pts, done: true }; earn(pts / mult, 'Scratch card', at(d, '21:00', r), k); }
      // claim a reward now and then
      const want = p.rewards[redemptions.length];
      if (want && age > 7 && r() < 0.12) {
        const [partner, name, cost, value] = REWARDS[want];
        if (points >= cost) {
          points -= cost; const when = at(d, '19:30', r);
          redemptions.unshift({ rewardId: want, title: partner + ': ' + name, code: 'MOMO-' + Math.floor(r() * 36 ** 6).toString(36).toUpperCase().padStart(6, '0'), upi: want.startsWith('cash') ? p.first.toLowerCase() + '@okaxis' : undefined, at: when, value, month: monthKey(d) });
          history.push({ day: k, at: when, label: name, pts: -cost, kind: 'redeem' });
          if (!badges.reward) badges.reward = k;
        }
      }
    }
    if (best >= 3 && !badges.streak3) badges.streak3 = dayKey(new Date());
    if (Object.values(log).some(l => l.rest)) badges.rest = Object.keys(log).find(k => log[k].rest);
    if (tasks.length >= 5) badges.planner = dayKey(daysAgo(p.joined));
    history.sort((a, b) => b.at - a.at);
    const created = new Date(daysAgo(p.joined)); created.setHours(9 + Math.floor(r() * 12), Math.floor(r() * 60));
    const seen = new Date(lastActive || created.getTime());
    const today = log[dayKey(new Date())] || { tasks: {}, doses: {} };
    const renews = new Date(); renews.setDate(renews.getDate() + 3 + Math.floor(r() * 25));
    const data = {
      version: 2, sample: false, onboarded: true, testUser: true, adminRev: 0,
      plan: { id: p.plan, since: dayKey(daysAgo(p.upgradedAfter ? p.joined - p.upgradedAfter : p.joined)), renews: dayKey(renews) },
      tasks, meds, log, history: history.slice(0, 200), redemptions, points, lifetime, goals: p.goals,
      caregiver: p.caregiver || { name: '', phone: '', alerts: true, alertAfter: 2, consent: false },
      avatar: Object.assign({ name: p.first, shoes: r() < 0.3 ? 'chappal' : 'sneakers', shoesColor: '#F4F4F0', hat: null, eyes: null, extra: null }, p.avatar),
      closet: { owned: ['shirt', 'jersey', 'shorts', 'skirt', 'cargo', 'watch', 'dupatta'].filter(id => Object.values(p.avatar).includes(id)) }, wardrobe: { owned: [], equipped: {} },
      settings: { companion: true, sound: r() < 0.7, volume: 0.5, motion: 'system', chattiness: 'normal', sass: true, suggestions: true, reminders: true, theme: 'system', wander: false, autoSleep: true, language: p.lang },
      habits: { freezes: p.plan === 'plus' && r() < 0.5 ? 1 : 0, badges, refillWarned: {}, badgesInit: true },
      lastVisit: seen.getTime(), study: { sessions: [], active: null }, weekSeen: null
    };
    const count = (o, v) => Object.values(o || {}).filter(x => x === v).length;
    return {
      id: p.id, email: `${p.first}.${p.last}@example.com`.toLowerCase(), name: p.first, goals: p.goals, plan: p.plan,
      points, lifetime, tasks_count: tasks.length, meds_count: meds.length,
      done_today: count(today.tasks, 'done'), doses_today: count(today.doses, 'taken'),
      avatar: data.avatar, data, admin_rev: 0,
      created_at: created.toISOString(), updated_at: seen.toISOString(), last_seen: seen.toISOString()
    };
  }

  window.MomentumTestUsers = {
    count: PEOPLE.length,
    make() { return PEOPLE.map(make); },
    isTest(u) { return !!(u && ((u.data && u.data.testUser) || /^7e57a001-/.test(u.id || ''))); }
  };
})();
