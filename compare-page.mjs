/**
 * compare-page.mjs — two deer, next to each other.
 *
 * Opens on the two bucks most likely to be one, each already zoomed to the animal.
 * Also /compare#deer=3 to look at one deer, #tag=41 for one photo, or #pair=41-57.
 * Each side is dragged, pinched and turned on its own, because two deer are never
 * in the same corner of two photos.
 */
import { registerSnippet } from './offline.mjs';
import { pageHtml } from './page-shell.mjs';

const SCRIPT = String.raw`
let D = null, bright = 1;
const sides = [], said = el('p', 'note'), acts = el('div', 'row acts'), askBox = el('div', 'ask');
said.setAttribute('role', 'status');
const when = t => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const kind = x => (x.sex === 'buck' && x.points ? x.points + '-point buck' : x.sex && x.sex !== 'unknown' ? x.sex : 'deer');

/** The photos behind one entry in the list at the top of a side. */
function photosOf(key) {
  const [k, v] = key.split(':');
  return D.items.filter(x => (k === 'deer' ? x.buckId === Number(v) : !x.buckId && (v === 'any' ? !['buck', 'doe'].includes(x.sex) : x.sex === v)));
}

function makeSide(n) {
  const s = { n, key: '', at: 0, frame: 0, z: 1, x: 0, y: 0, flip: false };
  const box = el('section', 'side'), pick = el('select'), view = el('div', 'view'), img = el('img'), cap = el('p', 'cap');
  pick.setAttribute('aria-label', n ? 'Second deer' : 'First deer'); img.alt = ''; img.draggable = false;
  view.tabIndex = 0; view.setAttribute('aria-label', 'Photo. Drag to move, plus and minus to zoom.');
  const b = (text, label, f) => { const x = el('button', null, text); x.type = 'button'; x.setAttribute('aria-label', label); x.title = label; x.onclick = f; return x; };
  const bar = el('div', 'bar');
  const turn = b('Flip', 'Flip left and right, to match antler sides', () => { s.flip = !s.flip; turn.classList.toggle('on', s.flip); place(); });
  const star = b('\u2606', 'Keep in favorites', async () => {
    const x = now(), id = x && x.frames[s.frame].id; if (!id) return;
    try { const on = !D.stars.includes(id); await api('POST', '/api/photos/' + encodeURIComponent(id) + '/star', { on }); D.stars = on ? D.stars.concat(id) : D.stars.filter(q => q !== id); for (const q of sides) q.mark(); }
    catch (err) { said.textContent = 'Not saved: ' + err.message; }
  });
  star.classList.add('editor');
  const mark = () => { const x = now(), on = Boolean(x && D.stars.includes(x.frames[s.frame].id)); star.textContent = on ? '\u2605' : '\u2606'; star.classList.toggle('on', on); star.setAttribute('aria-pressed', String(on)); };
  bar.append(b('\u2039', 'Photo before', () => step(-1)), b('\u203a', 'Next photo', () => step(1)), b('\u2212', 'Zoom out', () => zoom(1 / 1.5)), b('+', 'Zoom in', () => zoom(1.5)), turn, star);
  view.appendChild(img); box.append(pick, view, bar, cap);

  const place = () => {
    const w = view.clientWidth, h = view.clientHeight, mx = w * (s.z - 1) / 2, my = h * (s.z - 1) / 2;
    s.x = Math.max(-mx, Math.min(mx, s.x)); s.y = Math.max(-my, Math.min(my, s.y));
    img.style.transform = 'translate(' + s.x + 'px,' + s.y + 'px) scale(' + (s.flip ? -s.z : s.z) + ',' + s.z + ')';
    img.style.filter = bright === 1 ? '' : 'brightness(' + bright + ') contrast(' + (1 + (bright - 1) / 4) + ')';
  };
  // About the point given, so what is under your fingers stays there.
  const zoom = (by, px, py) => {
    const r = view.getBoundingClientRect(), was = s.z, cx = px === undefined ? 0 : px - r.left - r.width / 2, cy = py === undefined ? 0 : py - r.top - r.height / 2;
    s.z = Math.max(1, Math.min(10, s.z * by));
    s.x = cx - (cx - s.x) * s.z / was; s.y = cy - (cy - s.y) * s.z / was; place();
  };
  const now = () => photosOf(s.key)[s.at] || null;
  // Straight to the animal. One tap on Zoom out, or a double tap, shows the whole photo.
  const aim = () => {
    const x = now(), b = x && x.frames[s.frame].box, iw = img.naturalWidth, ih = img.naturalHeight;
    if (!b || !iw || !img.complete) return;
    const w = view.clientWidth, h = view.clientHeight, k = Math.min(w / iw, h / ih);
    s.z = Math.max(1, Math.min(6, 0.8 * Math.min(w / ((b[2] - b[0]) * k), h / ((b[3] - b[1]) * k))));
    s.x = -((b[0] + b[2]) / 2 - iw / 2) * k * s.z * (s.flip ? -1 : 1); s.y = -((b[1] + b[3]) / 2 - ih / 2) * k * s.z; place();
  };
  img.onload = aim;
  const show = () => {
    const x = now(), all = photosOf(s.key);
    s.z = 1; s.x = s.y = 0; img.hidden = !x;
    if (!x) { cap.textContent = 'No photos here.'; changed(); return; }
    img.src = x.frames[s.frame].file; place(); aim(); mark();
    cap.textContent = (x.name ? x.name + ', ' : '') + kind(x) + '. ' + x.camera + ', ' + when(x.at) + '. Visit ' + (s.at + 1) + ' of ' + all.length
      + (x.frames.length > 1 ? ', photo ' + (s.frame + 1) + ' of ' + x.frames.length : '') + '.';
    changed();
  };
  // Through the frames of a visit, then on to the next visit.
  const step = by => {
    const all = photosOf(s.key); if (!all.length) return;
    const f = s.frame + by;
    if (f >= 0 && f < all[s.at].frames.length) s.frame = f;
    else { s.at = (s.at + by + all.length) % all.length; s.frame = by > 0 ? 0 : all[s.at].frames.length - 1; }
    show();
  };
  const open = (key, id) => {
    s.key = key; pick.value = key;
    const all = photosOf(key), i = all.findIndex(x => x.id === id);
    s.at = i < 0 ? 0 : i; s.frame = all[s.at] ? all[s.at].first : 0; show();
  };
  const fill = () => {
    pick.textContent = '';
    const add = (key, name, sex) => { const c = photosOf(key).length; if (c) pick.appendChild(new Option(name + ' (' + c + ')', key)); };
    for (const d of D.deer) add('deer:' + d.id, d.name);
    add('sex:buck', 'Bucks with no name yet'); add('sex:doe', 'Does with no name yet'); add('sex:any', 'Other deer');
  };
  pick.onchange = () => open(pick.value);

  const down = new Map(); let gap = 0, tapped = 0;
  view.onpointerdown = e => { view.setPointerCapture(e.pointerId); down.set(e.pointerId, e); gap = 0;
    if (down.size === 1) { if (e.timeStamp - tapped < 300) { zoom(s.z > 1 ? 1 / s.z : 3, e.clientX, e.clientY); tapped = 0; } else tapped = e.timeStamp; } };
  view.onpointermove = e => {
    const was = down.get(e.pointerId); if (!was) return;
    down.set(e.pointerId, e);
    if (Math.hypot(e.clientX - was.clientX, e.clientY - was.clientY) > 4) tapped = 0;
    if (down.size === 1) { s.x += e.clientX - was.clientX; s.y += e.clientY - was.clientY; place(); return; }
    const p = [...down.values()], d = Math.hypot(p[0].clientX - p[1].clientX, p[0].clientY - p[1].clientY);
    if (gap) zoom(d / gap, (p[0].clientX + p[1].clientX) / 2, (p[0].clientY + p[1].clientY) / 2);
    gap = d;
  };
  view.onpointerup = view.onpointercancel = e => { down.delete(e.pointerId); gap = 0; };
  view.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY); }, { passive: false });
  view.onkeydown = e => {
    const k = { '+': () => zoom(1.5), '=': () => zoom(1.5), '-': () => zoom(1 / 1.5), ArrowLeft: () => step(-1), ArrowRight: () => step(1) }[e.key];
    if (k) { e.preventDefault(); k(); }
  };
  return Object.assign(s, { box, place, show, open, fill, now, mark });
}

const ruledOut = (a, b) => {
  const mine = x => (x.buckId ? D.items.filter(i => i.buckId === x.buckId).map(i => i.id) : [x.id]), A = new Set(mine(a)), B = new Set(mine(b));
  return D.apart.some(([p, q]) => (A.has(p) && B.has(q)) || (A.has(q) && B.has(p)));
};
/** The two most likely to be one deer, that nobody has answered about. */
function offer(p) {
  const a = D.items.find(x => x.id === p.a), b = D.items.find(x => x.id === p.b); if (!a || !b) return false;
  put(sides[0], a); put(sides[1], b); said.textContent = 'Could be the same buck. ' + p.why; return true;
}
/** What to put beside this one next: never the same deer, visit, or one already answered. */
function nextFor(a, after) {
  const can = D.items.filter(b => b.id !== a.id && (b.visitId === null || b.visitId !== a.visitId) && !(a.buckId && a.buckId === b.buckId) && b.sex === a.sex && !ruledOut(a, b));
  const one = []; const had = new Set();
  const far = b => Math.abs(Date.parse(b.at) - Date.parse(a.at)), off = b => (a.points && b.points ? Math.abs(a.points - b.points) : 1);
  for (const b of can.sort((p, q) => off(p) - off(q) || Boolean(q.buckId) - Boolean(p.buckId) || far(p) - far(q))) {
    const k = b.buckId ? 'd' + b.buckId : 't' + b.id; if (had.has(k)) continue; had.add(k); one.push(b);
  }
  if (!one.length) return null;
  const i = after ? one.findIndex(b => b.id === after) : -1;
  return one[(i + 1) % one.length];
}
const keyOf = x => (x.buckId ? 'deer:' + x.buckId : 'sex:' + (['buck', 'doe'].includes(x.sex) ? x.sex : 'any'));
const put = (s, x) => s.open(keyOf(x), x.id);

function changed() {
  if (sides.length < 2) return;
  const a = sides[0].now(), b = sides[1].now(); askBox.textContent = '';
  const same = acts.children[0], diff = acts.children[1], no = !a || !b || a.id === b.id;
  let why = '';
  if (!no && a.buckId && a.buckId === b.buckId) why = 'Both are tagged ' + a.name + '.';
  else if (!no && a.visitId !== null && a.visitId === b.visitId) why = 'Both are from one visit, so they are two deer.';
  else if (!no && ruledOut(a, b)) why = 'You said these are different deer.';
  else if (a && b && a.id === b.id) why = 'This is the same photo twice. Pick another on one side.';
  same.disabled = no || (why && !/You said/.test(why)); diff.disabled = no || Boolean(why);
  askBox.textContent = why;
}

async function load() { D = await api('GET', '/api/compare'); for (const s of sides) s.fill(); }
async function settle(body) {
  for (const b of acts.children) b.disabled = true;
  const a = sides[0].now(), b = sides[1].now();
  try {
    const r = await api('POST', '/api/compare', body || {}); await load();
    // The first side stays on its deer. The second moves on to the next question.
    // Taking one back shows the pair it was about.
    if (!body.undo && D.likely.length) { const says = r.says; offer(D.likely[0]); said.textContent = says + ' Next: ' + D.likely[0].why; }
    else {
    const of = id => D.items.find(x => x.id === id), keep = of(r.pair ? r.pair[0] : a.id) || D.items[0], next = !body.undo && nextFor(keep);
    put(sides[0], keep); put(sides[1], next || of(r.pair ? r.pair[1] : b.id) || D.items.find(x => x.id !== keep.id));
    said.textContent = r.says + (!next && !body.undo ? ' Nothing else to compare this one with.' : '');
    }
  } catch (err) { said.textContent = 'Not saved: ' + err.message + '.'; changed(); }
  acts.children[2].disabled = false; acts.children[3].disabled = false; acts.children[3].hidden = !D.undo;
}

function start() {
  if (D.items.length < 2) {
    const c = card(); c.append(el('h1', null, 'Nothing to compare yet'), el('p', null, 'This needs at least two photos tagged as a deer. They are tagged by themselves after each sync.'));
    main.replaceChildren(c); return;
  }
  const wrap = el('div', 'pair'); for (const n of [0, 1]) { sides.push(makeSide(n)); wrap.appendChild(sides[n].box); }
  const light = el('label', 'light', 'Brighten'), r = el('input'); r.type = 'range'; r.min = 1; r.max = 4; r.step = 0.1; r.value = 1;
  r.oninput = () => { bright = Number(r.value); for (const s of sides) s.place(); }; light.appendChild(r);
  const btn = (text, cls, f) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = f; acts.appendChild(b); return b; };
  btn('Same deer', 'primary editor', () => {
    const a = sides[0].now(), b = sides[1].now(), body = { a: a.id, b: b.id, same: true };
    if (!(a.buckId && b.buckId)) return settle(body);
    askBox.textContent = 'These have two names. Which one is right? Every visit moves to it.';
    const row = el('div', 'row');
    for (const x of [a, b]) { const k = el('button', null, x.name); k.type = 'button'; k.onclick = () => settle(Object.assign({ keep: x.buckId }, body)); row.appendChild(k); }
    askBox.appendChild(row);
  });
  btn('Different', 'editor', () => settle({ a: sides[0].now().id, b: sides[1].now().id, same: false }));
  btn('Show another', null, () => { const a = sides[0].now(), b = sides[1].now(), n = a && nextFor(a, b && b.id); said.textContent = n ? '' : 'Nothing else to compare this one with.'; if (n) put(sides[1], n); });
  btn('Undo', 'editor', () => settle({ undo: true })).hidden = !D.undo;
  const foot = el('div', 'foot'); const dock = el('div', 'dock'); dock.append(askBox, said, acts); foot.append(dock, light);
  main.replaceChildren(wrap, foot, el('p', 'note', 'Tines and the shape of the main beams tell bucks apart best, along with scars and torn ears. Antlers drop in winter and grow back different, so compare within one fall. Does are hard to tell apart, so leave those unless you are sure.'));
  for (const s of sides) s.fill();
  const begin = () => {
  const pair = /^#pair=(\d+)-(\d+)$/.exec(location.hash), hit = pair && (D.likely.find(p => p.a === +pair[1] && p.b === +pair[2]) || { a: +pair[1], b: +pair[2], why: '' });
  if ((hit && offer(hit)) || (location.hash.length < 2 && D.likely.length && offer(D.likely[0]))) return;
  const q = new URLSearchParams(location.hash.slice(1)), deer = Number(q.get('deer')), tag = Number(q.get('tag')), photo = q.get('photo');
  const first = D.items.find(x => (photo ? x.buckId === deer && x.frames.some(f => f.id === photo) : tag ? x.id === tag : deer ? x.buckId === deer : x.sex === 'buck' && !x.buckId)) || D.items.find(x => x.sex === 'buck') || D.items[0];
  put(sides[0], first); put(sides[1], nextFor(first) || D.items.find(x => x.id !== first.id));
  };
  begin(); window.addEventListener('hashchange', begin);
  window.addEventListener('resize', () => { for (const s of sides) s.place(); });
}
api('GET', '/api/compare').then(d => { D = d; start(); }, err => failed('load the photos', err));
`;

export const compareHtml = () => pageHtml({ title: 'Compare deer', here: '/bucks', register: registerSnippet(), script: SCRIPT,
  styles: `
  main { max-width: 1400px; }
  [hidden] { display: none !important; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .side { min-width: 0; } .side select { width: 100%; margin-bottom: 6px; }
  .view { position: relative; overflow: hidden; background: #000; border-radius: 10px; aspect-ratio: 4 / 3; max-height: 62vh; width: 100%; touch-action: none; cursor: grab; }
  .view img { width: 100%; height: 100%; object-fit: contain; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; pointer-events: none; }
  .bar { display: flex; gap: 6px; margin-top: 6px; } .bar button { flex: 1; padding: 8px 4px; min-width: 0; } .bar .on { border-color: var(--accent); color: var(--accent); }
  .cap { color: var(--muted); font-size: 13px; margin: 6px 0 0; }
  .ask { font-size: 15px; } .ask .row { margin: 8px 0; } .acts { margin: 8px 0; }
  .light { display: flex; gap: 10px; align-items: center; font-size: 14px; } .light input { flex: 1; max-width: 320px; }
  @media (max-width: 700px) { main { padding: 8px 10px 20px; gap: 10px; } .pair { grid-template-columns: 1fr; gap: 8px; } .view { aspect-ratio: auto; height: 25vh; }
    .side select { margin-bottom: 4px; } .bar { margin-top: 4px; } .cap { margin-top: 3px; } .foot { display: contents; } .dock { position: sticky; bottom: calc(51px + env(safe-area-inset-bottom)); z-index: 5; margin: 0 -10px; padding: 8px 10px; background: var(--bg); border-top: 1px solid var(--line); }
    .dock .note { margin: 0; } .dock .acts { margin: 6px 0 0; flex-wrap: nowrap; } .acts button { flex: 1 1 auto; padding: 9px 6px; font-size: 14px; } }
` });
