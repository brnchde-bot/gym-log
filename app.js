{
/* ---------- helpers ---------- */
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) && n >= 0 ? n : null; };
const r1 = n => Math.round(n * 10) / 10;
const fmt = n => r1(n).toLocaleString();
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => iso(new Date());
const day = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const okDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(day(s));
const show = (s, o = {day:'numeric', month:'short', year:'numeric'}) => day(s).toLocaleDateString(undefined, o);
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const conv = (w, from, to) => from === to || w == null ? w : r1(from === 'kg' ? w * 2.20462 : w / 2.20462);
const e1 = (w, r) => r > 1 ? w * (1 + r / 30) : r ? w : 0;
const ls = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const limit = (p, ms = 15000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

/* Exercises that load plates on a standard bar come first in each group */
const BAR = ['Bench press','Incline bench press','Overhead press','Deadlift','Romanian deadlift','Sumo deadlift','Squat','Front squat','Barbell row','Hip thrust','Close-grip bench press','Power clean','Barbell curl','Good morning','Barbell shrug'];
const LIB = {
 Chest:['Bench press','Incline bench press','Dumbbell bench press','Incline dumbbell press','Chest press machine','Incline chest press machine','Cable fly','Pec deck','Push-up','Dip'],
 Back:['Deadlift','Barbell row','Pull-up','Chin-up','Lat pulldown','Seated cable row','Machine row','Dumbbell row','T-bar row','Face pull','Back extension'],
 Legs:['Squat','Front squat','Romanian deadlift','Sumo deadlift','Hip thrust','Leg press','Leg extension','Leg curl','Bulgarian split squat','Lunge','Goblet squat','Hack squat','Calf raise','Hip adductor','Hip abductor','Good morning'],
 Shoulders:['Overhead press','Dumbbell shoulder press','Lateral raise','Rear delt fly','Front raise','Barbell shrug','Dumbbell shrug'],
 Arms:['Barbell curl','Dumbbell curl','Hammer curl','Machine biceps curl','EZ-bar reverse curl','Preacher curl','Cable curl','Forearm curl','Triceps pushdown','Single-arm triceps pushdown','Overhead triceps extension','Skull crusher','Close-grip bench press'],
 'Core and power':['Hanging leg raise','Cable crunch','Ab wheel rollout','Sit-up','Power clean','Kettlebell swing']};
const PLAN = {
 'Chest and biceps':['Bench press','Incline chest press machine','Dip','Dumbbell shoulder press','Lateral raise','Dumbbell curl','Machine biceps curl','Hammer curl','EZ-bar reverse curl'],
 'Back and triceps':['Pull-up','Lat pulldown','Machine row','Barbell row','Triceps pushdown','Single-arm triceps pushdown','Forearm curl'],
 'Arms and legs':['Dumbbell curl','Machine biceps curl','Hammer curl','EZ-bar reverse curl','Triceps pushdown','Single-arm triceps pushdown','Forearm curl','Leg extension','Leg curl','Leg press']};
/* A planned workout uses whatever exercises were logged under that name last time,
   unless that was before its list above was last changed (times in ms) */
const SINCE = {'Arms and legs': 1798451015634, 'Back and triceps': 1798450908843, 'Chest and biceps': 1798450802505};
const planEx = n => W.find(w => w.name === n && w.created >= (SINCE[n] || 0))?.ex.map(x => x.n) || PLAN[n];

/* ---------- storage: the same calls on claude.ai (db + assets) and as an installed app (IndexedDB) ---------- */
const cloud = async () => {
  const [db, assets] = await Promise.all([window.claude?.use?.('db'), window.claude?.use?.('assets')]);
  if (!db) return null;
  return {
    watch: (c, ok, bad) => db.collection(c).onSnapshot(s => ok(s.docs.map(d => ({...d.data(), id: d.id})), s.metadata.fromCache), bad),
    set: (c, id, d) => db.doc(c + '/' + id).set(d),
    del: (c, id) => db.doc(c + '/' + id).delete(),
    addBlob: assets && (async b => (await assets.upload(b)).id),
    delBlob: id => assets?.delete(id),
    url: async id => '/_blob/' + encodeURIComponent(id)
  };
};
const device = async () => {
  const d = await new Promise((ok, no) => { const q = indexedDB.open('gymlog', 1); q.onupgradeneeded = () => { q.result.createObjectStore('docs'); q.result.createObjectStore('blobs'); }; q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  const tx = (s, mode, f) => new Promise((ok, no) => { const t = d.transaction(s, mode), q = f(t.objectStore(s)); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
  const subs = {}, urls = {};
  const tell = async c => subs[c]?.((await tx('docs', 'readonly', s => s.getAll(IDBKeyRange.bound(c + '/', c + '/\uffff')))), false);
  navigator.storage?.persist?.().catch(() => {});
  return {
    watch(c, ok, bad) { subs[c] = ok; tell(c).catch(bad); },
    async set(c, id, v) { await tx('docs', 'readwrite', s => s.put({...v, id}, c + '/' + id)); tell(c); },
    async del(c, id) { await tx('docs', 'readwrite', s => s.delete(c + '/' + id)); tell(c); },
    async addBlob(b) { const id = uid(); await tx('blobs', 'readwrite', s => s.put(b, id)); return id; },
    delBlob: id => tx('blobs', 'readwrite', s => s.delete(id)),
    async url(id) { if (!urls[id]) { const b = await tx('blobs', 'readonly', s => s.get(id)); if (b) urls[id] = URL.createObjectURL(b); } return urls[id]; }
  };
};

/* ---------- state ---------- */
let store = null, raw = [], W = [], P = [], loaded = {};
let cfg = {unit: /^en-(US|LR)|^my/i.test(navigator.language) ? 'lb' : 'kg', ...ls.get('gym.cfg')};
let A = null, aStamp = 0;            // workout being logged, and when it last changed
let tab = 'workout', lift = null, metric = 'e1', range = 'all', pose = 'Front', query = '', openIds = new Set();
let cmp = {}, swiping = () => false, focusEx = 0, stale = false, popAt = '';

const cleanW = w => ({
  id: String(w.id), date: okDate(w.date) ? w.date : today(), name: String(w.name || 'Workout').slice(0, 80), created: +w.created || 0, mins: +w.mins || 0,
  u: w.u === 'lb' ? 'lb' : 'kg',
  ex: (Array.isArray(w.ex) ? w.ex : []).map(x => ({n: String(x.n).slice(0, 80), sets: (Array.isArray(x.sets) ? x.sets : []).map(s => ({w: num(s.w) || 0, r: num(s.r) || 0, ...(s.warm ? {warm: true} : {})}))}))});
const rebuild = () => {
  W = raw.map(cleanW).map(w => ({...w, u: cfg.unit, ex: w.ex.map(x => ({n: x.n, sets: x.sets.map(s => ({...s, w: conv(s.w, w.u, cfg.unit)}))}))}))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
};
const work = x => x.sets.filter(s => !s.warm && s.r > 0);
const vol = w => w.ex.reduce((t, x) => t + work(x).reduce((a, s) => a + s.w * s.r, 0), 0);
const sessions = n => W.flatMap(w => { const s = w.ex.filter(x => x.n === n).flatMap(work); return s.length ? [{date: w.date, id: w.id, sets: s}] : []; });
const last = n => { for (const w of W) if (w.id !== A?.id) { const x = w.ex.find(x => x.n === n && x.sets.length); if (x) return {date: w.date, sets: x.sets}; } return null; };
const top1 = sets => sets.reduce((m, s) => Math.max(m, e1(s.w, s.r)), 0);
const setTx = s => (s.w ? fmt(s.w) + ' × ' : '') + s.r + (s.w ? '' : ' reps');
const allNames = () => [...new Set([...Object.values(LIB).flat(), ...W.flatMap(w => w.ex.map(x => x.n))])];

/* ---------- messages ---------- */
let toastT;
const toast = (msg, undo) => {
  const t = $('toast'); clearTimeout(toastT); t.textContent = ''; t.append(msg); t.hidden = false; try { t.hidePopover(); t.showPopover(); } catch {}
  if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { t.hidden = true; undo(); }; t.append(b); }
  toastT = setTimeout(() => t.hidden = true, undo ? 7000 : 3500);
};
const note = m => { $('note').hidden = !m; $('note').firstChild.textContent = m || ''; };
const problem = e => e?.code === 'quota_exceeded' ? 'Storage is full. Delete some photos or old workouts, then try again.' : 'Could not reach your saved data. Check your connection and try again.';
const save = async (c, id, d) => { if (!store) throw new Error('offline'); return limit(store.set(c, id, d)); };

/* Draft: kept on the phone on every keystroke, sent to storage shortly after */
let pushT, pushing = false, again = false;
const push = async () => {
  if (!store) return; if (pushing) { again = true; return; }
  pushing = true;
  try { await limit(store.set('state', 'active', {updated: aStamp, a: A})); } catch {}
  pushing = false; if (again) { again = false; push(); }
};
const touch = () => { aStamp = Date.now(); ls.set('gym.active', {updated: aStamp, a: A}); clearTimeout(pushT); pushT = setTimeout(push, 1200); };
const adopt = d => { if (d && d.updated > aStamp) { aStamp = d.updated; A = d.a ? JSON.parse(JSON.stringify(d.a)) : null; if (A && A.u !== cfg.unit) convA(cfg.unit); ls.set('gym.active', {updated: aStamp, a: A}); return true; } };
const convA = u => { for (const x of A.ex) for (const s of x.sets) if (num(s.w) != null) s.w = String(conv(num(s.w), A.u, u)); A.u = u; };

/* ---------- barbell drawing ---------- */
const PL = {kg: [[25,'#c8102e',92],[20,'#3b332d',92],[15,'#fff6ee',84],[10,'#6b5d52',74],[5,'#fff6ee',54],[2.5,'#14100d',44],[1.25,'#c9beb4',36]],
            lb: [[45,'#c8102e',92],[35,'#3b332d',84],[25,'#fff6ee',74],[10,'#6b5d52',56],[5,'#fff6ee',44],[2.5,'#c9beb4',36]]};
const plates = w => { let s = (w - (cfg.unit === 'kg' ? 20 : 45)) / 2; const o = []; for (const p of PL[cfg.unit]) while (s >= p[0] - .001 && o.length < 10) { o.push(p); s -= p[0]; } return o; };
const barbell = w => {
  const ps = plates(w); let g = '<rect x="0" y="96" width="640" height="8" rx="4" fill="#4a3f37"/><rect x="0" y="101" width="640" height="3" fill="#241d18"/>';
  for (const m of [1, -1]) {
    let x = 180, s = '<rect x="-178" y="90" width="178" height="20" rx="3" fill="#fff6ee"/><rect x="-178" y="102" width="178" height="8" rx="3" fill="#d9c9bb"/><rect x="0" y="82" width="10" height="36" rx="3" fill="#14100d"/>', at = 0;
    for (const [kg, c, h] of ps) { const t = kg >= 15 ? 21 : kg >= 10 ? 17 : 12; at -= t + 2; s += `<g><rect x="${at}" y="${100 - h}" width="${t}" height="${h * 2}" rx="5" fill="${c}" stroke="${c === '#c8102e' ? '#000' : 'var(--band)'}" stroke-width="2"/><rect x="${at + t * .62}" y="${101 - h}" width="${t * .32}" height="${h * 2 - 2}" rx="3" fill="#000" opacity=".2"/></g>`; }
    if (ps.length && at > -160) s += `<rect x="${at - 15}" y="80" width="13" height="40" rx="3" fill="#5b4d43"/>`;
    g += `<g transform="translate(${m > 0 ? x : 640 - x} 0) scale(${m} 1)">${s}</g>`;
  }
  return `<svg class="bar" viewBox="0 0 640 200" role="img" aria-label="Barbell loaded to ${fmt(w)} ${cfg.unit}">${g}</svg>`;
};
const plateTx = w => { const p = plates(w), bar = cfg.unit === 'kg' ? 20 : 45; return `${fmt(w)} ${cfg.unit}: ` + (w < bar ? 'lighter than a standard bar' : p.length ? [...new Set(p.map(x => x[0]))].map(k => p.filter(x => x[0] === k).length + ' × ' + k).join(' + ') + ' each side' : 'just the bar'); };

/* ---------- views ---------- */
const ICON = {play: 'M7 4l13 8-13 8z', plus: 'M12 5v14M5 12h14', check: 'M5 12.5l5 5L19 7', cam: 'M3 7h4l2-3h6l2 3h4v13H3zM12 9.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z', again: 'M4 12a8 8 0 108-8H7M10 1L7 4l3 3', edit: 'M4 20l1-5L16 4l4 4L9 19z',
 'Chest and biceps': 'M2 12h20M6 6v12M18 6v12M9 9v6M15 9v6', 'Back and triceps': 'M12 3v17M5 13l7 7 7-7', 'Arms and legs': 'M8 3l-1 9 2 9h4M16 3l1 9-2 9h4'};
const I = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l5 5L19 7"/></svg>';
const wait = () => loaded.workouts ? '' : '<p class="muted">Loading your saved workouts…</p>';
const btnCfg = '<button class="txt" data-a="settings">Settings</button>';

const vStart = () => {
  let best = null; for (const w of W) for (const x of w.ex) if (BAR.includes(x.n)) for (const s of work(x)) if (!best || s.w > best.w) best = {w: s.w, n: x.n};
  const seen = new Set(), recent = W.filter(w => !PLAN[w.name] && !seen.has(w.name) && seen.add(w.name)).slice(0, 6);
  return `<div class="band"><div class="in"><div class="row sp"><h1>Workout</h1>${btnCfg}</div>
   ${barbell(best?.w || 0)}<p class="muted">${best ? `Your heaviest barbell lift: ${esc(best.n)}, ${fmt(best.w)} ${cfg.unit}` : 'The bar loads up as you log heavier lifts.'}</p></div></div>
  <div class="in body"><button class="go wide" data-a="start">${I('play')}Start workout</button>
  <h2 style="margin-top:28px">Workouts</h2><div class="tiles">${Object.keys(PLAN).map(n => { const x = planEx(n); return `<button data-a="starter" data-v="${n}">${I(n)}<b>${n}</b><small>${esc(x.slice(0, 3).join(', '))}${x.length > 3 ? ` and ${x.length - 3} more` : ''}</small></button>`; }).join('')}</div>
  ${recent.length ? `<h2 style="margin-top:28px">Other workouts</h2><ul class="list">${recent.map(w => `<li><button class="pick" data-a="repeat" data-v="${esc(w.id)}"><span><b>${esc(w.name)}</b><small>${esc(w.ex.map(x => x.n).join(', '))}</small></span><small style="white-space:nowrap">${show(w.date, {day:'numeric', month:'short'})}</small></button></li>`).join('')}</ul>` : wait()}</div>`;
};
const ph = (x, i) => { const p = last(x.n)?.sets[i], q = x.sets[i - 1]; return {w: p ? (p.w || '') : q ? q.w : '', r: p ? p.r : q ? q.r : '', p}; };
const isPR = (x, s) => { const b = top1(sessions(x.n).filter(q => q.id !== A.id).flatMap(q => q.sets)), v = e1(num(s.w) || 0, num(s.r) || 0); return s.d && !s.warm && b > 0 && v > b + .05 && v >= top1(x.sets.filter(q => q.d && !q.warm).map(q => ({w: num(q.w) || 0, r: num(q.r) || 0}))); };
const bandLoad = () => {
  const x = A.ex[Math.min(focusEx, A.ex.length - 1)]; if (!x || !BAR.includes(x.n)) return '';
  let i = x.sets.findIndex(s => !s.d); if (i < 0) i = x.sets.length - 1; if (i < 0) return '';
  const w = num(x.sets[i].w) ?? num(ph(x, i).w); return w ? barbell(w) + `<p class="muted">${esc(x.n)}, ${plateTx(w)}</p>` : '';
};
const doneSets = () => A.ex.flatMap(x => x.sets.filter(s => s.d));
const statTx = () => { const s = doneSets(); return plural(s.length, 'set') + ' done, ' + fmt(s.reduce((t, q) => t + (q.warm ? 0 : (num(q.w) || 0) * (num(q.r) || 0)), 0)) + ' ' + cfg.unit + ' lifted'; };
const vActive = () => `<div class="band"><div class="in"><div class="row sp"><h1>${esc(A.name)}</h1><button class="lite" data-a="finish">${I('check')}${A.editing ? 'Save' : 'Finish'}</button></div>
  <p><span id="stat">${statTx()}</span></p><div id="load">${bandLoad()}</div></div></div>
  <div class="in body">${A.ex.map((x, i) => { const l = last(x.n); return `<section class="ex"><div class="row sp"><h2>${esc(x.n)}</h2><span class="row" style="flex:none;gap:0;flex-wrap:nowrap">${i ? `<button class="txt" data-a="up" data-i="${i}" aria-label="Move ${esc(x.n)} up">Move up</button>` : ''}<button class="txt del" data-a="rmEx" data-i="${i}" aria-label="Remove ${esc(x.n)}">Remove</button></span></div>
   <p class="sm" style="margin:2px 0 6px">${l ? 'Last time, ' + show(l.date, {day:'numeric', month:'short'}) : 'First time logging this'}</p>
   <div class="set hd"><span>Set</span><span>Last</span><span>${cfg.unit}</span><span>Reps</span><span>Done</span></div>
   ${x.sets.map((s, j) => { const p = ph(x, j), k = x.sets.slice(0, j + 1).filter(q => !q.warm).length; return `<div class="set${s.d ? ' done' : ''}" data-i="${i}" data-j="${j}"><button data-a="warm" aria-label="Set ${j + 1}${s.warm ? ', warm-up' : ''}. Toggle warm-up">${s.warm ? 'W' : k}</button><span class="prev">${isPR(x, s) ? '<span class="pr">New best</span>' : p.p ? setTx(p.p) : '–'}</span><input id="w${i}-${j}" data-f="w" inputmode="decimal" autocomplete="off" aria-label="Weight, set ${j + 1}" value="${esc(s.w)}" placeholder="${esc(p.w)}"><input id="r${i}-${j}" data-f="r" inputmode="numeric" autocomplete="off" aria-label="Reps, set ${j + 1}" value="${esc(s.r)}" placeholder="${esc(p.r)}"><button class="tick${popAt === i + '-' + j ? ' pop' : ''}" data-a="tick" aria-pressed="${!!s.d}" aria-label="Set ${j + 1} done">${TICK}</button></div>`; }).join('')}
   <div class="row" style="margin-top:6px"><button data-a="addSet" data-i="${i}">${I('plus')}Add set</button>${x.sets.length > 1 ? `<button class="txt" data-a="rmSet" data-i="${i}">Remove last set</button>` : ''}</div></section>`; }).join('') || '<p>No exercises yet. Add your first one to start logging sets.</p>'}
  <button class="${A.ex.length ? '' : 'go '}wide" data-a="addEx" style="margin-top:8px">${I('plus')}Add exercise</button>
  ${A.ex.length ? '<p class="sm">Grey numbers are from last time. Tick a set to accept them, or type over them. Tap a set number to mark it as a warm-up.</p>' : ''}
  <div class="two" style="margin-top:20px"><label>Workout name<input id="aName" maxlength="80" value="${esc(A.name)}"></label><label>Date<input id="aDate" type="date" value="${esc(A.date)}"></label></div>
  <button class="txt del" data-a="discard" style="margin-top:14px">${A.editing ? 'Cancel editing' : 'Discard workout'}</button></div>`;

const vHistory = () => {
  const m = new Date(); m.setHours(0, 0, 0, 0); m.setDate(m.getDate() - (m.getDay() + 6) % 7);
  const wk = Array.from({length: 12}, (_, i) => { const a = new Date(m); a.setDate(a.getDate() - 7 * (11 - i)); const b = new Date(a); b.setDate(b.getDate() + 7); return W.filter(w => w.date >= iso(a) && w.date < iso(b)).length; }), mx = Math.max(3, ...wk);
  return `<div class="band"><div class="in"><h1>History</h1><p class="muted">Workouts per week, last 12 weeks. This week is white.</p>
   <div class="weeks" role="img" aria-label="Workouts per week, oldest first: ${wk.join(', ')}">${wk.map(n => `<div>${n || ''}<i style="height:${n / mx * 80}%"></i></div>`).join('')}</div></div></div>
  <div class="in body"><input id="q" type="search" placeholder="Search by workout or exercise" aria-label="Search history" value="${esc(query)}"><div id="hist" style="margin-top:8px">${histList()}</div></div>`;
};
const histList = () => {
  const q = query.trim().toLowerCase(), l = W.filter(w => !q || (w.name + ' ' + w.ex.map(x => x.n).join(' ')).toLowerCase().includes(q));
  if (!l.length) return loaded.workouts ? `<p>${q ? 'Nothing matches that search.' : 'Finished workouts show up here, with every set you logged.'}</p>` : wait();
  return `<ul class="list">${l.slice(0, 200).map(w => `<li><details data-id="${esc(w.id)}"${openIds.has(w.id) ? ' open' : ''}><summary><div class="row sp"><h3>${esc(w.name)}</h3><span class="sm">${show(w.date, {weekday:'short', day:'numeric', month:'short', year:'numeric'})}</span></div><span class="sm">${plural(w.ex.length, 'exercise')}, ${plural(w.ex.reduce((t, x) => t + work(x).length, 0), 'set')}, ${fmt(vol(w))} ${cfg.unit}${w.mins ? ', ' + w.mins + ' min' : ''}</span></summary>
   ${w.ex.map(x => `<b>${esc(x.n)}</b><p class="sets">${x.sets.map(s => setTx(s) + (s.warm ? ' (warm-up)' : '')).join(', ')}</p>`).join('')}
   <div class="row" style="padding-bottom:14px"><button data-a="repeat" data-v="${esc(w.id)}">${I('again')}Do again</button><button data-a="edit" data-v="${esc(w.id)}">${I('edit')}Edit</button><button class="txt del" data-a="delW" data-v="${esc(w.id)}">Delete</button></div></details></li>`).join('')}</ul>${l.length > 200 ? '<p class="sm">Showing the latest 200. Search to find older ones.</p>' : ''}`;
};

const MET = {e1: ['Est. 1-rep max', s => top1(s)], w: ['Heaviest', s => Math.max(...s.map(q => q.w))], v: ['Volume', s => s.reduce((t, q) => t + q.w * q.r, 0)], r: ['Most reps', s => Math.max(...s.map(q => q.r))]};
const names = () => { const m = new Map(); for (const w of W) for (const x of w.ex) if (work(x).length && !m.has(x.n)) m.set(x.n, 1); return [...m.keys()]; };
let pts = [];
const vStrength = () => {
  const ns = names();
  if (!ns.length) return `<div class="band"><div class="in"><h1>Strength</h1>${barbell(0)}<p class="muted">Log a workout and each exercise gets its own strength chart here.</p></div></div><div class="in body">${wait()}<button class="go wide" data-a="tab" data-v="workout">${I('play')}Go to workout</button></div>`;
  if (!ns.includes(lift)) lift = ns[0];
  const all = sessions(lift).reverse(), bw = all.every(s => s.sets.every(q => !q.w)), mk = bw ? 'r' : metric === 'r' ? 'e1' : metric, f = MET[mk][1], unit = bw ? 'reps' : cfg.unit;
  const cut = new Date(); cut.setMonth(cut.getMonth() - 3);
  let use = range === '3m' ? all.filter(s => s.date >= iso(cut)) : all;
  pts = use.map(s => ({t: +day(s.date), date: s.date, v: r1(f(s.sets)), unit}));
  const hv = all.flatMap(s => s.sets).reduce((a, b) => b.w > a.w || b.w === a.w && b.r > a.r ? b : a), top = bw ? Math.max(...all.map(s => f(s.sets))) : Math.max(...all.map(s => top1(s.sets)));
  const d = pts.length > 1 ? r1(pts.at(-1).v - pts[0].v) : null;
  const lead = ns.map(n => ({n, v: Math.max(...sessions(n).map(s => top1(s.sets)))})).filter(x => x.v).sort((a, b) => b.v - a.v), mx = lead[0]?.v;
  return `<div class="band"><div class="in"><h1>Strength</h1><label style="margin-top:12px">Exercise<select id="lift" style="background:#140a02;color:#fff">${ns.map(n => `<option${n === lift ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
   <div class="figs"><div><b>${fmt(top)} ${unit}</b><span>${bw ? 'most reps' : 'best est. 1-rep max'}</span></div>${bw ? '' : `<div><b>${fmt(hv.w)} × ${hv.r}</b><span>heaviest set</span></div>`}<div><b>${all.length}</b><span>${all.length === 1 ? 'session' : 'sessions'}</span></div></div></div></div>
  <div class="in body">${bw ? '' : `<div class="seg" role="group" aria-label="Measure">${['e1','w','v'].map(k => `<button data-a="metric" data-v="${k}" aria-pressed="${k === mk}">${MET[k][0]}</button>`).join('')}</div>`}
   <div class="seg" role="group" aria-label="Period" style="margin-top:8px"><button data-a="range" data-v="3m" aria-pressed="${range === '3m'}">Last 3 months</button><button data-a="range" data-v="all" aria-pressed="${range === 'all'}">All time</button></div>
   ${pts.length ? `<div class="chart"><svg id="ch" role="img" aria-label="${esc(lift)}, ${MET[mk][0]} per session. Values are listed below."></svg><div class="tip" id="tip" hidden></div></div>` : '<p>No sessions in the last 3 months.</p>'}
   <p class="sm">${d == null ? 'Log this exercise again to see a trend.' : `${d > 0 ? 'Up ' + fmt(d) : d < 0 ? 'Down ' + fmt(-d) : 'No change'} ${d ? unit : ''} from the first session shown to the latest.`}${bw ? '' : ' Estimated 1-rep max is weight × (1 + reps ÷ 30), and is most reliable for sets under about 10 reps.'}</p>
   <h2 style="margin:24px 0 6px">Sessions</h2><ul class="list">${all.slice(-30).reverse().map(s => `<li style="padding:10px 0"><div class="row sp"><b>${show(s.date)}</b><span>${fmt(f(s.sets))} ${unit}</span></div><span class="sm">${s.sets.map(setTx).join(', ')}</span></li>`).join('')}</ul>
   ${lead.length > 1 ? `<h2 style="margin:24px 0 6px">All your best lifts</h2><p class="sm" style="margin:0">Estimated 1-rep max, ${cfg.unit}</p><ul class="list">${lead.map(x => `<li><button class="pick" data-a="lift" data-v="${esc(x.n)}"><span style="flex:1"><span class="row sp"><span>${esc(x.n)}</span><span>${fmt(x.v)}</span></span><span class="meter" style="display:block;width:${x.v / mx * 100}%"></span></span></button></li>`).join('')}</ul>` : ''}</div>`;
};
let hit = null;
const draw = (s = $('ch')) => {
  if (!s || !pts.length) return;
  const w = s.clientWidth, h = 240, L = 46, R = 14, T = 34, B = 28, vs = pts.map(p => p.v); let lo = Math.min(...vs), hi = Math.max(...vs); if (hi === lo) { hi += 5; lo = Math.max(0, lo - 5); }
  const st0 = (hi - lo) / 3, m = 10 ** Math.floor(Math.log10(st0)), st = [1, 2, 2.5, 5, 10].map(k => k * m).find(k => k >= st0); lo = Math.max(0, Math.floor(lo / st) * st); hi = Math.ceil(hi / st) * st;
  const a = pts[0].t, z = pts.at(-1).t, X = t => z === a ? (L + w - R) / 2 : L + (t - a) / (z - a) * (w - L - R), Y = v => h - B - (v - lo) / (hi - lo) * (h - T - B); let g = '';
  for (let v = lo; v <= hi + st / 9; v += st) g += `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const o = {day:'numeric', month:'short'}; g += z === a ? `<text x="${X(a)}" y="${h - 6}" text-anchor="middle">${show(pts[0].date, o)}</text>` : `<text x="${L}" y="${h - 6}">${show(pts[0].date, o)}</text><text x="${w - R}" y="${h - 6}" text-anchor="end">${show(pts.at(-1).date, o)}</text>`;
  g += `<line id="cx" y1="${T}" y2="${h - B}" stroke="var(--soft)" visibility="hidden"/><polyline fill="none" stroke="var(--or)" stroke-width="2" stroke-linejoin="round" points="${pts.map(p => X(p.t) + ',' + Y(p.v)).join(' ')}"/>`;
  if (pts.length < 40) g += pts.map(p => `<circle cx="${X(p.t)}" cy="${Y(p.v)}" r="4.5" fill="var(--or)" stroke="var(--bg)" stroke-width="2"/>`).join('');
  s.innerHTML = g;
  hit = x => { const p = pts.reduce((q, r) => Math.abs(X(r.t) - x) < Math.abs(X(q.t) - x) ? r : q), t = $('tip'), c = $('cx'); c.setAttribute('x1', X(p.t)); c.setAttribute('x2', X(p.t)); c.setAttribute('visibility', 'visible'); t.textContent = `${show(p.date)}: ${fmt(p.v)} ${p.unit}`; t.hidden = false; t.style.left = Math.max(0, Math.min(w - t.offsetWidth, X(p.t) - t.offsetWidth / 2)) + 'px'; };
  s.onpointermove = s.onpointerdown = e => hit(e.clientX - s.getBoundingClientRect().left);
  s.onpointerleave = () => { $('tip').hidden = true; $('cx').setAttribute('visibility', 'hidden'); };
};
addEventListener('resize', () => draw());

const POSES = ['Front', 'Side', 'Back'];
const BODY = '<svg viewBox="0 0 120 150" aria-hidden="true"><circle cx="60" cy="26" r="17"/><path d="M50 40h20v10c22 2 34 10 36 28l5 40-13 3-9-34-4 63H35l-4-63-9 34-13-3 5-40c2-18 14-26 36-28z"/></svg>';
const pw = p => p.bw ? fmt(conv(p.bw, p.u, cfg.unit)) + ' ' + cfg.unit : '';
const vPhotos = () => {
  const of = P.filter(p => p.pose === pose), a = of.find(p => p.id === cmp[pose]?.a) || of.at(-1), b = of.find(p => p.id === cmp[pose]?.b) || of[0];
  const fig = (p, w) => p ? `<figure><button data-a="photo" data-v="${esc(p.id)}" style="padding:0;width:100%;background:none"><img class="ph" data-blob="${esc(p.blob)}" alt="${w}, ${esc(p.pose)} view, ${show(p.date)}"></button><figcaption><b>${show(p.date)}</b>${p.bw ? '<br>' + pw(p) : ''}</figcaption></figure>` : `<figure><div class="blank">${BODY}</div><figcaption>${w}</figcaption></figure>`;
  let line = 'Take photos in the same spot and light so changes are easy to see.';
  if (a && b && a !== b) { const d = Math.round((day(b.date) - day(a.date)) / 864e5); line = plural(Math.abs(d), 'day') + ' apart'; if (a.bw && b.bw) { const k = r1(conv(b.bw, b.u, cfg.unit) - conv(a.bw, a.u, cfg.unit)); line += `, ${k > 0 ? 'up ' : k < 0 ? 'down ' : 'same body weight'}${k ? fmt(Math.abs(k)) + ' ' + cfg.unit : ''}`; } }
  const months = {}; for (const p of P) (months[p.date.slice(0, 7)] ??= []).push(p);
  return `<div class="band"><div class="in"><div class="row sp"><h1>Photos</h1><button class="lite" data-a="addPhoto">${I('cam')}Add photos</button></div>
   <div class="seg" role="group" aria-label="Pose to compare" style="margin-top:12px;background:#0000002b">${POSES.map(p => `<button data-a="pose" data-v="${p}" aria-pressed="${p === pose}"${p === pose ? ' style="background:#140a02;color:var(--or)"' : ''}>${p}</button>`).join('')}</div>
   <div class="duo" style="max-width:480px;margin-inline:auto">${fig(a, 'Before')}${fig(b === a ? null : b, 'After')}</div><p class="muted" style="margin-top:10px">${line}</p></div></div>
  <div class="in body">${P.length ? Object.values(months).map(l => `<h2>${show(l[0].date, {month:'long', year:'numeric'})}</h2><div class="grid">${l.map(p => `<button data-a="photo" data-v="${esc(p.id)}"><img class="ph" loading="lazy" data-blob="${esc(p.blob)}" alt="${esc(p.pose)} view"><span>${show(p.date, {day:'numeric', month:'short'})}, ${esc(p.pose.toLowerCase())}</span></button>`).join('')}</div>`).join('') : loaded.photos ? '<p>No photos yet. Add front, side and back shots today and you have your starting point.</p>' : '<p class="muted">Loading your photos…</p>'}</div>`;
};

const hydrate = root => { if (store) root.querySelectorAll('img[data-blob]').forEach(async i => { const u = await store.url(i.dataset.blob).catch(() => 0); if (u) i.src = u; }); };
const view = t => t === 'workout' ? (A ? vActive() : vStart()) : t === 'history' ? vHistory() : t === 'strength' ? vStrength() : vPhotos();
const mark = t => document.querySelectorAll('nav button').forEach(b => b.dataset.v === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
const render = (keep = true) => {
  const m = $('main'), y = m.scrollTop; stale = false;
  m.innerHTML = view(tab);
  m.scrollTop = keep ? y : 0;
  mark(tab);
  hydrate(m); draw(); popAt = '';
};
/* Saved data changed: redraw, but never under someone's typing */
const refresh = () => { const f = document.activeElement; if (swiping()) stale = true; else if (f && $('main').contains(f) && /INPUT|SELECT/.test(f.tagName)) stale = true; else render(); };
addEventListener('focusout', () => setTimeout(() => { if (stale) refresh(); }, 250));
/* Installed app: replace the address, so the iPhone's edge swipe has no old tabs to go back through */
const address = () => { if (location.hash !== '#' + tab) { if (window.PWA) history.replaceState(null, '', '#' + tab); else location.hash = tab; } };
const go = t => { tab = t; address(); render(false); };
addEventListener('hashchange', () => { const t = location.hash.slice(1); if (t !== tab && ['workout','history','strength','photos'].includes(t)) { tab = t; render(false); } });

/* ---------- swipe between tabs ----------
   The neighbouring page is drawn beside the current one and both move with the finger.
   On release they glide on together, then the neighbour's own elements become the page, so nothing is redrawn. */
{
  const TABS = ['workout', 'history', 'strength', 'photos'], m = $('main'), stage = m.parentNode;
  const calm = matchMedia('(prefers-reduced-motion:reduce)');
  let s = null, settle = null, frame = 0;
  const near = d => TABS[(TABS.indexOf(tab) + d + 4) % 4];
  const ghost = d => s.g[d] ??= (() => { const g = document.createElement('div'); g.className = 'page'; g.inert = true; g.innerHTML = view(near(d)); stage.append(g); hydrate(g); draw(g.querySelector('#ch')); return g; })();
  const place = () => { frame = 0; if (!s?.on) return; const d = s.dx < 0 ? 1 : -1; if (s.dx) ghost(d); m.style.transform = `translate3d(${s.dx}px,0,0)`; for (const k of [1, -1]) if (s.g[k]) s.g[k].style.transform = `translate3d(${s.dx + k * s.w}px,0,0)`; };
  /* Listen on the stage, since a quick second swipe can land on the page still gliding in. Also listen on the touched
     element itself: finishing that glide takes it off the page, and its events would no longer reach the stage. */
  const seen = new WeakSet(), once = f => e => { if (!seen.has(e)) { seen.add(e); f(e); } };
  let held = null;
  const hold = el => { if (held) for (const [n, f] of LISTEN) held.removeEventListener(n, f); held = el; if (el) for (const [n, f] of LISTEN) el.addEventListener(n, f, {passive: false}); };
  stage.addEventListener('touchstart', e => {
    const chart = e.target.closest('.chart');
    settle?.(); // a new swipe can start before the last one has finished gliding
    if (s?.on) release(false), settle?.();
    const t = e.touches[0];
    s = e.touches.length > 1 || chart ? null : {x: t.clientX, y: t.clientY, dx: 0, on: false, g: {}, w: m.clientWidth, log: []};
    hold(s ? e.target : null);
  }, {passive: true});
  const move = e => {
    if (!s) return;
    const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (!s.on) { if (Math.hypot(dx, dy) < 8) return; if (Math.abs(dx) < Math.abs(dy) * 1.3) { s = null; return; } s.on = true; s.x = t.clientX; }
    if (e.cancelable) e.preventDefault();
    s.dx = Math.max(-s.w, Math.min(s.w, t.clientX - s.x)); s.log.push([e.timeStamp, t.clientX]); if (s.log.length > 6) s.log.shift();
    frame ||= requestAnimationFrame(place);
  };
  const release = ok => {
    if (!s) return; if (!s.on) { s = null; return; }
    cancelAnimationFrame(frame); place();
    const {dx, w, g, log} = s, a = log[0], z = log.at(-1), v = z && z[0] > a[0] ? (z[1] - a[1]) / (z[0] - a[0]) : 0, d = dx < 0 ? 1 : -1;
    const turn = ok && dx !== 0 && Math.sign(dx + v * 160) === Math.sign(dx) && Math.abs(dx + v * 160) > w * .33, to = turn ? -d * w : 0, next = near(d);
    s = null; if (turn) mark(next);
    const ms = calm.matches ? 0 : Math.max(170, Math.min(340, Math.abs(to - dx) / Math.max(Math.abs(v), .9))), o = {duration: ms, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'forwards'};
    const run = [[m, 0], ...[1, -1].filter(k => g[k]).map(k => [g[k], k * w])].map(([el, at]) => el.animate([{transform: `translate3d(${dx + at}px,0,0)`}, {transform: `translate3d(${to + at}px,0,0)`}], o));
    settle = () => {
      settle = null;
      if (turn) { tab = next; m.replaceChildren(...g[d].childNodes); m.scrollTop = 0; address(); }
      run.forEach(q => q.cancel()); m.style.transform = ''; Object.values(g).forEach(q => q.remove());
      if (stale) refresh();
    };
    const mine = settle; run[0].onfinish = () => { if (settle === mine) mine(); };
  };
  const LISTEN = [['touchmove', once(move)], ['touchend', once(() => release(true))], ['touchcancel', once(() => release(false))]];
  for (const [n, f] of LISTEN) stage.addEventListener(n, f, {passive: false});
  swiping = () => !!(s?.on || settle);
}

/* ---------- celebration for a new best ---------- */
const party = b => {
  if (!b?.animate || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const q = b.getBoundingClientRect();
  for (let i = 0; i < 26; i++) { const e = document.createElement('i'), a = Math.random() * 6.28, d = 70 + Math.random() * 150; e.className = 'bit'; e.style.cssText = `left:${q.left + q.width / 2}px;top:${q.top + q.height / 2}px;background:${['var(--or)','#fff','#ffb000','var(--band)'][i % 4]}`; document.body.append(e);
    e.animate([{transform: 'none', opacity: 1}, {transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d + 60}px) rotate(${a * 200}deg)`, opacity: 0}], {duration: 900, easing: 'cubic-bezier(.1,.7,.4,1)'}).onfinish = () => e.remove(); }
};

/* ---------- sheets ---------- */
const dlg = $('dlg');
const sheet = h => { $('dlgIn').innerHTML = h; hydrate(dlg); if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; };
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener('close', () => { files.forEach(f => URL.revokeObjectURL(f.url)); files = []; });
const head = t => `<div class="row sp"><h2>${t}</h2><button class="txt" data-a="close">Close</button></div>`;

const exList = q => {
  q = q.trim(); const k = q.toLowerCase(), all = allNames(), own = all.filter(n => !Object.values(LIB).flat().includes(n)), g = {...(own.length ? {'Your exercises': own} : {}), ...LIB};
  const item = n => `<li><button class="pick" data-a="pickEx" data-v="${esc(n)}">${esc(n)}</button></li>`;
  return (q && !all.some(n => n.toLowerCase() === k) ? `<button class="go wide" data-a="pickEx" data-v="${esc(q)}">Add “${esc(q)}” as a new exercise</button>` : '') +
    Object.entries(g).map(([t, l]) => [t, l.filter(n => !k || (n + ' ' + t).toLowerCase().includes(k))]).filter(x => x[1].length).map(([t, l]) => `<h3 style="margin-top:18px">${t}</h3><ul class="list">${l.map(item).join('')}</ul>`).join('');
};
let files = [];
const photoForm = () => sheet(head('Add photos') + `<div class="stack">${files.length ? `<div class="grid" style="margin:0">${files.map((f, i) => `<div><img class="ph" src="${f.url}" alt="Photo ${i + 1}"><select id="fp${i}" aria-label="Pose for photo ${i + 1}" data-fp="${i}">${POSES.map(p => `<option${p === f.pose ? ' selected' : ''}>${p}</option>`).join('')}</select></div>`).join('')}</div>` : ''}
  <label>${files.length ? 'Add more' : 'Take or choose photos'}<input id="file" type="file" accept="image/*" multiple></label>
  <div class="two"><label>Date<input id="pDate" type="date" value="${esc(pf.date)}"></label><label>Body weight (${cfg.unit}), optional<input id="pBw" inputmode="decimal" autocomplete="off" value="${esc(pf.bw)}"></label></div>
  <label>Note, optional<input id="pNote" maxlength="200" value="${esc(pf.note)}"></label><button class="go wide" data-a="savePhotos"${files.length ? '' : ' disabled'}>Save ${files.length > 1 ? files.length + ' photos' : 'photo'}</button></div>`);
let pf = {};
const keepPf = () => { if ($('pDate')) pf = {date: $('pDate').value, bw: $('pBw').value, note: $('pNote').value}; };
/* Shrinks to 1600 px JPEG. Redrawing also strips location data from the file. */
const shrink = async f => {
  const u = URL.createObjectURL(f), im = new Image(); im.src = u;
  try { await im.decode(); } catch { URL.revokeObjectURL(u); throw new Error('That file could not be read as a photo: ' + f.name); }
  const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('That photo could not be processed.')), 'image/jpeg', .85));
};
const photoView = id => { const p = P.find(p => p.id === id); if (!p) return; sheet(head(show(p.date)) + `<div class="stack"><img class="full" data-blob="${esc(p.blob)}" alt="${esc(p.pose)} view">
  <div class="row"><button data-a="useCmp" data-k="a" data-v="${esc(id)}">Use as before</button><button data-a="useCmp" data-k="b" data-v="${esc(id)}">Use as after</button></div>
  <div class="two"><label>Date<input id="eDate" type="date" value="${esc(p.date)}"></label><label>Pose<select id="ePose">${POSES.map(q => `<option${q === p.pose ? ' selected' : ''}>${q}</option>`).join('')}</select></label></div>
  <label>Body weight (${cfg.unit})<input id="eBw" inputmode="decimal" autocomplete="off" value="${p.bw ? conv(p.bw, p.u, cfg.unit) : ''}"></label><label>Note<input id="eNote" maxlength="200" value="${esc(p.note)}"></label>
  <div class="row sp"><button class="go" data-a="editPhoto" data-v="${esc(id)}">Save changes</button><button class="txt del" data-a="delPhoto" data-v="${esc(id)}">Delete photo</button></div></div>`); };
const settings = () => sheet(head('Settings') + `<div class="stack"><div><b>Weight unit</b><div class="seg" style="margin-top:4px">${['kg','lb'].map(u => `<button data-a="unit" data-v="${u}" aria-pressed="${u === cfg.unit}">${u}</button>`).join('')}</div><span class="sm">Everything already logged is converted.</span></div>
  <div><b>Backup</b><p class="sm" style="margin:2px 0 8px">One file with every workout and photo. ${window.PWA ? 'Your data lives only on this device, so save a backup now and then.' : 'Use it to move to another copy of this app.'}</p><button data-a="backup">Save backup file</button></div>
  <label>Restore from backup<input id="restore" type="file" accept=".json,application/json"></label><p class="sm" style="margin:0">Version 11</p></div>`);
const setCfg = o => { cfg = {...cfg, ...o}; ls.set('gym.cfg', cfg); save('state', 'settings', {unit: cfg.unit}).catch(() => toast('Setting changed on this device, but not saved to your account.')); };

/* ---------- workout actions ---------- */
const newA = (name, ex) => { if (A) { go('workout'); toast('Finish or discard this workout first.'); return; } focusEx = 0; A = {id: uid(), name, date: today(), started: Date.now(), u: cfg.unit, ex}; touch(); go('workout'); };
const blank = n => { const l = last(n); return {n, sets: (l ? l.sets : [0, 0, 0]).map(s => ({w: '', r: '', ...(s.warm ? {warm: true} : {})}))}; };
const partName = () => { const h = new Date().getHours(); return h < 12 ? 'Morning workout' : h < 17 ? 'Afternoon workout' : 'Evening workout'; };
const finish = async all => {
  const ex = A.ex.map(x => ({n: x.n, sets: x.sets.filter(s => num(s.r) > 0 && (s.d || all)).map(s => ({w: num(s.w) || 0, r: num(s.r), ...(s.warm ? {warm: true} : {})}))})).filter(x => x.sets.length);
  if (!ex.length) { dlg.close(); toast('Tick at least one set with reps first.'); return; }
  const w = {date: okDate(A.date) ? A.date : today(), name: A.name.trim() || 'Workout', created: A.created || A.started, mins: A.editing ? A.mins || 0 : Math.max(1, Math.round(((A.lastTick || Date.now()) - A.started) / 6e4)), u: A.u, ex};
  document.querySelectorAll('[data-a^=finish]').forEach(b => b.disabled = true);
  try { await save('workouts', A.id, w); } catch (e) { document.querySelectorAll('[data-a^=finish]').forEach(b => b.disabled = false); dlg.close(); toast(problem(e) + ' Your workout is kept here until then.'); return; }
  if (!raw.some(q => q.id === A.id)) { raw = [...raw, {...w, id: A.id}]; rebuild(); }
  openIds.add(A.id); A = null; touch(); if (dlg.open) dlg.close(); go('history'); toast('Workout saved.');
};
const act = {
  close: () => dlg.close(), tab: d => go(d.v), settings,
  start: () => newA(partName(), []), starter: d => newA(d.v, planEx(d.v).map(blank)),
  repeat: d => { const w = W.find(w => w.id === d.v); newA(w.name, w.ex.map(x => blank(x.n))); },
  edit: d => { if (A) { go('workout'); toast('Finish or discard this workout first.'); return; } const w = W.find(w => w.id === d.v); focusEx = 0; A = {id: w.id, editing: true, name: w.name, date: w.date, created: w.created, mins: w.mins, started: Date.now(), u: cfg.unit, ex: w.ex.map(x => ({n: x.n, sets: x.sets.map(s => ({...s, w: s.w ? String(s.w) : '', r: String(s.r), d: true}))}))}; touch(); go('workout'); },
  delW: async d => { const w = raw.find(w => w.id === d.v), {id, ...body} = w; try { if (!store) throw 0; await limit(store.del('workouts', id)); raw = raw.filter(q => q.id !== id); rebuild(); render(); toast('Workout deleted.', () => save('workouts', id, body).catch(e => toast(problem(e)))); } catch (e) { toast(problem(e)); } },
  addEx: () => { sheet(head('Add exercise') + `<div style="margin-top:12px"><input id="exQ" type="search" autocomplete="off" placeholder="Search, or type a new one" aria-label="Search exercises" maxlength="80"></div><div id="exL">${exList('')}</div>`); },
  pickEx: d => { const n = allNames().find(x => x.toLowerCase() === d.v.toLowerCase()) || d.v; A.ex.push(blank(n)); focusEx = A.ex.length - 1; touch(); dlg.close(); render(); document.querySelectorAll('.ex')[focusEx]?.scrollIntoView({block: 'center'}); },
  rmEx: d => { const i = +d.i, x = A.ex.splice(i, 1)[0], id = A.id; touch(); render(); toast(x.n + ' removed.', () => { if (A?.id === id) { A.ex.splice(i, 0, x); touch(); render(); } }); },
  up: d => { const i = +d.i; [A.ex[i - 1], A.ex[i]] = [A.ex[i], A.ex[i - 1]]; focusEx = i - 1; touch(); render(); },
  addSet: d => { A.ex[d.i].sets.push({w: '', r: ''}); focusEx = +d.i; touch(); render(); }, rmSet: d => { A.ex[d.i].sets.pop(); touch(); render(); },
  warm: (d, b) => { const {i, j} = b.parentNode.dataset, s = A.ex[i].sets[j]; s.warm = !s.warm; touch(); render(); },
  tick: (d, b) => {
    const {i, j} = b.parentNode.dataset, x = A.ex[i], s = x.sets[j], p = ph(x, +j); focusEx = +i;
    if (s.d) { s.d = false; } else {
      if (s.w === '') s.w = String(p.w || ''); if (s.r === '') s.r = String(p.r || '');
      if (!(num(s.r) > 0)) { render(); $(`r${i}-${j}`).focus(); toast('Enter the reps for this set first.'); return; }
      s.d = true; popAt = i + '-' + j; if (!A.editing) A.lastTick = Date.now();
      if (isPR(x, s)) toast(`New best on ${x.n}: est. 1-rep max ${fmt(e1(num(s.w), num(s.r)))} ${cfg.unit}`);
    } const best = s.d && isPR(x, s); touch(); render(); if (best) party(document.querySelector(`.set[data-i="${i}"][data-j="${j}"] .tick`)); },
  finish: () => {
    const open = A.ex.flatMap(x => x.sets).filter(s => !s.d && num(s.r) > 0).length, n = doneSets().length;
    if (!open) return finish(false);
    sheet(head('Save workout') + `<div class="stack"><p style="margin:0">${plural(open, 'set')} you filled in ${open === 1 ? "isn't" : "aren't"} ticked as done.</p><button class="go wide" data-a="finishAll">Save all filled-in sets</button>${n ? '<button class="wide" data-a="finishTicked">Save ticked sets only</button>' : ''}</div>`); },
  finishAll: () => finish(true), finishTicked: () => finish(false),
  discard: () => { const old = A; A = null; touch(); render(false); toast(old.editing ? 'Changes dropped.' : 'Workout discarded.', () => { if (!A) { A = old; touch(); go('workout'); } }); },
  metric: d => { metric = d.v; render(); }, range: d => { range = d.v; render(); }, lift: d => { lift = d.v; render(false); }, pose: d => { pose = d.v; render(); },
  unit: d => { if (d.v === cfg.unit) return; if (A) { convA(d.v); touch(); } setCfg({unit: d.v}); rebuild(); render(); settings(); },
  addPhoto: () => { pf = {date: today(), bw: '', note: ''}; photoForm(); }, photo: d => photoView(d.v),
  savePhotos: async (d, b) => {
    keepPf(); if (!store?.addBlob) { toast('Photos can only be saved when you are signed in as the owner.'); return; } b.disabled = true;
    const date = okDate(pf.date) ? pf.date : today(), bw = num(pf.bw); let n = 0, total = files.length;
    try { while (files.length) { const f = files[0]; b.textContent = `Saving ${n + 1} of ${total}`; const blob = await limit(store.addBlob(f.blob), 90000); await save('photos', uid(), {date, pose: f.pose, blob, bw, u: cfg.unit, note: pf.note.trim(), created: Date.now()}); URL.revokeObjectURL(f.url); files.shift(); n++; } pose = 'Front'; dlg.close(); toast(plural(n, 'photo') + ' saved.'); }
    catch (e) { photoForm(); toast((n ? plural(n, 'photo') + ' saved. ' : '') + (e?.code && !['unavailable','revoked','quota_exceeded'].includes(e.code) && e.message || problem(e))); } },
  useCmp: d => { const p = P.find(p => p.id === d.v); pose = p.pose; (cmp[pose] ??= {})[d.k] = p.id; dlg.close(); render(false); },
  editPhoto: async d => { const {id, ...p} = P.find(p => p.id === d.v); try { await save('photos', id, {...p, date: okDate($('eDate').value) ? $('eDate').value : p.date, pose: $('ePose').value, bw: num($('eBw').value), u: cfg.unit, note: $('eNote').value.trim()}); dlg.close(); toast('Photo details saved.'); } catch (e) { toast(problem(e)); } },
  delPhoto: async (d, b) => { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to delete for good'; return; } const p = P.find(p => p.id === d.v); try { if (!store) throw 0; await limit(store.del('photos', p.id)); await Promise.resolve(store.delBlob(p.blob)).catch(() => {}); dlg.close(); toast('Photo deleted.'); } catch (e) { toast(problem(e)); } },
  backup: async (d, b) => {
    if (!loaded.workouts || !loaded.photos) { toast('Your saved data is still loading. Try again in a moment.'); return; }
    b.disabled = true; let miss = 0; const ph = [];
    for (const [i, p] of P.entries()) { b.textContent = `Packing photo ${i + 1} of ${P.length}`; try { const r = await fetch(await store.url(p.blob)); if (!r.ok) throw 0; const bl = await r.blob(); ph.push({...p, data: await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(bl); })}); } catch { miss++; } }
    const data = new Blob([JSON.stringify({app: 'gym-progress-log', v: 1, workouts: raw, photos: ph})], {type: 'application/json'}), filename = `gym-backup-${today()}.json`;
    try { if (window.PWA) { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; a.click(); } else { const dl = await window.claude?.use?.('downloads'); if (!dl) throw 0; await dl.save({filename, data}); } toast(miss ? `Backup made, but ${plural(miss, 'photo')} could not be included.` : 'Backup file ready.'); } catch { toast('The backup file was not saved.'); }
    b.disabled = false; b.textContent = 'Save backup file'; }
};
const restore = async f => {
  try {
    const j = JSON.parse(await f.text()); if (j.app !== 'gym-progress-log') throw new Error('x'); let n = 0, m = 0;
    if (!loaded.photos) throw new Error('x');
    for (const w of j.workouts || []) { const {id, ...b} = cleanW(w); await save('workouts', id, b); n++; toast(`Restoring workout ${n}`); }
    for (const p of j.photos || []) { if (P.some(q => q.id === p.id) || !store.addBlob) continue; const x = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(p.data); if (!x || !okDate(p.date)) continue; const blob = await store.addBlob(new Blob([Uint8Array.from(atob(x[2]), c => c.charCodeAt(0))], {type: x[1]})); await save('photos', String(p.id), {date: p.date, pose: POSES.includes(p.pose) ? p.pose : 'Front', bw: num(p.bw), u: p.u === 'lb' ? 'lb' : 'kg', note: String(p.note || ''), created: +p.created || 0, blob}); m++; toast(`Restoring photo ${m}`); }
    dlg.close(); toast(`Restored ${plural(n, 'workout')} and ${plural(m, 'photo')}.`);
  } catch (e) { toast(e?.message === 'x' || e instanceof SyntaxError ? 'That is not a backup from this app.' : problem(e)); }
};

document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) act[b.dataset.a](b.dataset, b); });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.f && A) { const {i, j} = t.parentNode.dataset; A.ex[i].sets[j][t.dataset.f] = t.value; focusEx = +i; touch(); $('load').innerHTML = bandLoad(); $('stat').textContent = statTx(); }
  else if (t.id === 'aName' && A) { A.name = t.value; document.querySelector('h1').textContent = t.value; touch(); }
  else if (t.id === 'aDate' && A) { A.date = t.value; touch(); }
  else if (t.id === 'q') { query = t.value; $('hist').innerHTML = histList(); }
  else if (t.id === 'exQ') $('exL').innerHTML = exList(t.value);
});
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'lift') { lift = t.value; t.blur(); render(); }
  else if (t.id === 'restore' && t.files[0]) restore(t.files[0]);
  else if (t.dataset.fp) files[t.dataset.fp].pose = t.value;
  else if (t.id === 'file') { keepPf(); const l = [...t.files]; t.disabled = true; for (const f of l) try { const blob = await shrink(f); files.push({blob, url: URL.createObjectURL(blob), pose: POSES[files.length % 3]}); } catch (x) { toast(x.message); } keepPf(); photoForm(); }
});
document.addEventListener('toggle', e => { const d = e.target; if (d.dataset?.id) d.open ? openIds.add(d.dataset.id) : openIds.delete(d.dataset.id); }, true);
const flush = () => { if (document.visibilityState === 'hidden' && pushT) { clearTimeout(pushT); push(); } };
document.addEventListener('visibilitychange', flush);

/* ---------- start ---------- */
const boot = async h => {
  const o = ls.get('gym.active'); if (h?.aStamp) { A = h.A; aStamp = h.aStamp; } else if (o) { A = o.a; aStamp = o.updated; }
  if (h?.tab) ({tab, lift, metric, range, pose} = {tab, lift, metric, range, pose, ...h});
  const t = location.hash.slice(1); if (['workout','history','strength','photos'].includes(t)) tab = t;
  render();
  const slow = setTimeout(() => note('Can’t reach your saved data yet. You can keep logging and it stays on this device.'), 10000);
  try { store = window.PWA ? await device() : await cloud(); } catch { store = null; }
  if (!store) { clearTimeout(slow); note(window.PWA ? 'This browser is blocking storage, so nothing can be saved. Turn off private browsing.' : 'Saving is unavailable here. Open this page while signed in to Claude.'); return; }
  const got = k => (l, cached) => {
    if (!cached) { loaded[k] = true; if (loaded.workouts && loaded.photos && loaded.state) { clearTimeout(slow); note(''); } }
    if (k === 'workouts') { raw = l; rebuild(); }
    else if (k === 'photos') P = l.filter(p => okDate(p.date)).map(p => ({...p, pose: POSES.includes(p.pose) ? p.pose : 'Front'})).sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0));
    else { let ch = false; const s = l.find(d => d.id === 'settings'), a = l.find(d => d.id === 'active');
      if (s && s.unit !== cfg.unit && !cached) { const u = s.unit === 'lb' ? 'lb' : 'kg'; if (A && A.u !== u) convA(u); cfg = {unit: u}; ls.set('gym.cfg', cfg); rebuild(); ch = true; }
      if (adopt(a)) ch = true; else if (!cached && A && aStamp > (a?.updated || 0) && !pushing) push(); if (!ch) return; }
    refresh();
  };
  const bad = () => { clearTimeout(slow); note('Lost the connection to your saved data. Close and reopen the app to reconnect.'); };
  for (const k of ['state', 'workouts', 'photos']) store.watch(k, got(k), bad);
};
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({tab, lift, metric, range, pose, A, aStamp}));
hot?.ready ? hot.ready(boot) : boot(hot?.data);
if (window.PWA && 'serviceWorker' in navigator) {
  // An app left open in the background never reloads by itself, so look for a new version each time it comes back.
  navigator.serviceWorker.register('sw.js').then(r => document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') r.update().catch(() => {}); })).catch(() => {});
}
}
