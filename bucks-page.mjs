/**
 * bucks-page.mjs — the named bucks, and one buck's whole history.
 *
 * Opening a buck puts his number in the address (#3), so Back works and a
 * profile can be bookmarked. Everything said about him is said in visits you
 * confirmed; see bucks.mjs for what the page deliberately does not claim.
 */

import { headMeta, navHtml, shellStyles } from './page-shell.mjs';
import { registerSnippet } from './offline.mjs';

const BROWSER = String.raw`
const main = document.getElementById('main');
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
};
const card = heading => {
  const c = el('section', 'card');
  if (heading) c.appendChild(el('h2', null, heading));
  return c;
};
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const date = iso => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const when = iso => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
  + ', ' + new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

async function api(method, url, body) {
  const res = await fetch(url, { method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

/** A star keeps a photo on the My season page. */
let STARS = new Set();
function starButton(id) {
  const b = el('button', 'star editor'); b.type = 'button';
  const show = () => { const on = STARS.has(id); b.textContent = on ? '\u2605' : '\u2606'; b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Remove from favorites' : 'Keep in favorites'); };
  b.onclick = async () => { const on = !STARS.has(id); try { await api('POST', '/api/photos/' + encodeURIComponent(id) + '/star', { on }); on ? STARS.add(id) : STARS.delete(id); show(); } catch (err) { b.title = 'Not saved: ' + err.message; } };
  show(); return b;
}

let turn = 0;          // a slow answer must not draw over a later click

async function route() {
  const mine = ++turn;
  const id = Number(location.hash.slice(1)) || null;
  try {
    if (id) STARS = new Set(await api('GET', '/api/stars').catch(() => []));
    const data = await api('GET', id ? '/api/bucks/' + id + '/profile' : '/api/bucks/summary');
    if (mine !== turn) return;
    if (id) renderBuck(data); else renderList(data);
    window.scrollTo(0, 0);
  } catch (err) {
    if (mine !== turn) return;
    const c = card(null);
    c.appendChild(el('p', 'note bad', 'Could not read this: ' + err.message));
    c.appendChild(back());
    main.replaceChildren(c);
  }
}

function back() {
  const a = el('a', 'back', '← All deer');
  a.href = '#';
  return a;
}

function renderList(bucks) {
  document.title = 'Deer — TrailCam';
  if (!bucks.length) {
    const c = card('No deer told apart yet');
    c.appendChild(el('p', 'note', 'When two photos look likely to be the same buck, they show up here side by side. You can also name one yourself in Review.'));
    main.replaceChildren(c);
    suggest();
    return;
  }
  const what = b => (b.sex === 'doe' ? 'Doe' : 'Buck') + (b.points ? ', ' + b.points + ' points' : '');
  const list = el('div', 'list');
  for (const b of [...bucks.filter(x => x.sex !== 'doe'), ...bucks.filter(x => x.sex === 'doe')]) {
    const a = el('a', 'card buck');
    a.href = '#' + b.id;
    a.appendChild(el('b', null, b.name));
    a.appendChild(el('span', null, what(b)));
    a.appendChild(el('span', null, b.visits
      ? plural(b.visits, 'visit') + ' on ' + plural(b.cameras, 'camera')
      : 'no sightings'));
    if (b.visits) a.appendChild(el('span', null, 'last seen ' + date(b.lastSeen) + ' at ' + b.lastCamera));
    list.appendChild(a);
  }
  main.replaceChildren(list, compareLink('', 'Compare two deer side by side'));
  suggest();
}

/** The app's own suggestion, with the answer one tap away. Leaving it changes nothing. */
async function suggest(says) {
  const turnOf = turn, D = await api('GET', '/api/compare').catch(() => null);
  if (!D || turn !== turnOf) return;
  const was = document.getElementById('suggest'), p = D.likely[0], find = id => D.items.find(x => x.id === id);
  if (!p) { if (was) was.replaceWith(Object.assign(card('That is all of them'), { id: 'suggest' })); return; }
  const a = find(p.a), b = find(p.b), c = card('Could these be the same buck?'); c.id = 'suggest';
  if (says) c.appendChild(el('p', 'note', says));
  c.appendChild(el('p', 'near', p.why));
  const two = el('div', 'two');
  for (const x of [a, b]) {
    const f = x.frames[x.first], fig = el('a', 'crop'), box = el('span', 'shot'), img = el('img'); fig.href = '/compare#pair=' + p.a + '-' + p.b; img.alt = 'Buck at ' + x.camera; img.src = f.file;
    img.onload = () => { box.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight; if (!f.box) return; const [l, t, r, d] = f.box, k = Math.min(6, 0.85 * Math.min(img.naturalWidth / (r - l), img.naturalHeight / (d - t)));
      const at = (mid, full) => Math.max(0, Math.min(100, (mid / full - 0.5 / k) / (1 - 1 / k) * 100)); if (k > 1.05) { img.style.transformOrigin = at((l + r) / 2, img.naturalWidth) + '% ' + at((t + d) / 2, img.naturalHeight) + '%'; img.style.transform = 'scale(' + k + ')'; } };
    box.appendChild(img); fig.append(box, el('span', 'cap', (x.name ? x.name + ', ' : '') + x.camera + ', ' + date(x.at))); two.appendChild(fig);
  }
  c.appendChild(two);
  const row = el('div', 'row');
  const btn = (text, same) => { const k = el('button', 'editor' + (same ? ' primary' : ''), text); k.type = 'button'; k.onclick = async () => {
    for (const q of row.querySelectorAll('button')) q.disabled = true;
    try { const r = await api('POST', '/api/compare', { a: p.a, b: p.b, same }); await suggest(r.says); } catch (err) { c.appendChild(el('p', 'note bad', 'Not saved: ' + err.message)); } }; row.appendChild(k); };
  // Two names already: which one stays is asked on the full page.
  if (!(a.buckId && b.buckId)) btn('Same buck', true);
  btn('Different', false);
  const more = el('a', 'cmp', 'Look closer'); more.href = '/compare#pair=' + p.a + '-' + p.b; row.appendChild(more); c.appendChild(row);
  c.appendChild(el('p', 'note', 'You can leave this. Nothing is joined unless you say so.'));
  if (was) was.replaceWith(c); else main.prepend(c);
}
function compareLink(hash, text) { const a = el('a', 'cmp', text); a.href = '/compare' + hash; return a; }

function gap(min) {
  if (min < 60) return plural(min, 'minute');
  if (min < 48 * 60) return plural(Math.round(min / 60), 'hour');
  return plural(Math.round(min / 1440), 'day');
}
const far = m => (m < 400 ? Math.round(m * 1.09361) + ' yd' : (m / 1609.344).toFixed(1) + ' mi');

const VISITOR = document.documentElement.classList.contains('visitor');

function renderBuck(b) {
  document.title = b.name + ' — TrailCam';
  const parts = [back(), aboutCard(b), huntCard(b)];
  if (b.visits) parts.push.apply(parts, [whereCard(b), whenCard(b), weatherCard(b), historyCard(b)].filter(Boolean));
  main.replaceChildren.apply(main, parts);
}

/** Where and when to sit for him. Fetched after the page, because it ranks two weeks. */
function huntCard(b) {
  const c = card('Where and when to hunt this deer'), wait = el('p', 'note', 'Checking the forecast…');
  c.appendChild(wait);
  api('GET', '/api/bucks/' + b.id + '/hunt').then(h => {
    const parts = [el('p', 'near', h.say)];
    if (h.best.length) {
      const ul = el('ol', 'times');
      for (const t of h.best) {
        const li = el('li'), a = el('a');
        a.href = '/plan#' + t.date + '-' + t.window + '-deer' + b.id;
        a.append(el('b', null, new Date(t.date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + t.stand),
          el('span', t.verdict === 'sit' ? 'ok' : 'warn', t.verdict === 'sit' ? 'Sit' : 'Maybe'),
          el('i', null, t.label + ', ' + t.windFrom + ' wind' + (t.seen ? ', seen ' + (t.seen === 1 ? 'once' : t.seen + 'x') + ' in this light' : '') + (t.why ? '. ' + t.why.charAt(0).toUpperCase() + t.why.slice(1) : '')));
        li.appendChild(a); ul.appendChild(li);
      }
      parts.push(ul);
    }
    if (h.note) parts.push(el('p', 'note', h.note));
    if (h.stands.length) {
      parts.push(el('h3', null, 'Stands this deer was near'));
      for (const s of h.stands) { const p = el('p', 'near'); p.append(el('b', null, s.name + '. '), s.text); parts.push(p); }
    }
    if (h.blind.length) parts.push(el('p', 'note', 'No camera is near ' + h.blind.join(', ') + ', so it cannot show this deer.'));
    wait.replaceWith.apply(wait, parts);
  }).catch(err => { wait.textContent = 'Could not work this out: ' + err.message; });
  return c;
}

/** Antlers change every year, so the count can too. The name stays until you change it. */
function pointsRow(b) {
  const row = el('p', 'points'), sel = el('select'), said = el('span', 'note');
  const label = el('label', null, 'Points'); label.htmlFor = sel.id = 'points'; said.setAttribute('role', 'status');
  sel.appendChild(new Option('not counted', ''));
  for (let n = 1; n <= 40; n++) sel.appendChild(new Option(String(n), String(n)));
  sel.value = b.points ? String(b.points) : '';
  sel.disabled = VISITOR;
  sel.onchange = async () => {
    try { b.points = (await api('PATCH', '/api/bucks/' + b.id, { points: sel.value ? Number(sel.value) : null })).points; said.textContent = ' Saved.'; }
    catch (err) { said.textContent = ' Not saved: ' + err.message; }
  };
  row.append(label, sel, said);
  return row;
}

/** The weather on the visits that have any. Counts, because his hours are not known. */
function weatherCard(b) {
  const w = b.weather;
  if (!w || w.visits < 3) return null;
  const c = card('Weather when seen');
  c.append(el('h3', null, 'Wind from'), bars(w.wind.map(x => ({ name: x.key, n: x.visits }))), el('h3', null, 'Temperature'), bars(w.temp.map(x => ({ name: x.label, n: x.visits }))));
  c.appendChild(el('p', 'caveat', w.visits + ' of ' + b.visits + ' visits have weather recorded. This shows what the weather was, not what this deer prefers: a wind that blows most days tops the list for any deer.'));
  return c;
}

/** The name, and the way to change it. Every tag points at the deer, not the name. */
function nameRow(b) {
  const row = el('div', 'namerow');
  const show = focus => {
    const go = el('button', 'editor', 'Rename');
    go.type = 'button';
    go.onclick = edit;
    row.replaceChildren(el('h1', null, b.name), go);
    if (focus) go.focus();
  };
  const edit = () => {
    const form = el('form', 'rename');
    const box = el('input');
    box.value = b.name; box.maxLength = 60; box.setAttribute('aria-label', 'New name');
    const save = el('button', null, 'Save name');
    const stop = el('button', null, 'Cancel');
    stop.type = 'button';
    stop.onclick = () => show(true);
    const said = el('span', 'note bad');
    said.setAttribute('role', 'alert');
    form.onkeydown = e => { if (e.key === 'Escape') show(true); };
    form.onsubmit = async e => {
      e.preventDefault();
      save.disabled = true;
      try {
        b.name = (await api('PATCH', '/api/bucks/' + b.id, { name: box.value })).name;
        document.title = b.name + ' — TrailCam';
        show(true);
      } catch (err) {
        said.textContent = 'Not renamed: ' + err.message + '.';
        save.disabled = false;
        box.focus();
      }
    };
    form.append(box, save, stop, said);
    row.replaceChildren(form);
    box.select();
  };
  show(false);
  return row;
}

function aboutCard(b) {
  const c = card(null);
  c.appendChild(nameRow(b));
  if (b.sex !== 'doe') c.appendChild(pointsRow(b));
  if (b.visits) {
    c.appendChild(compareLink('#deer=' + b.id, 'Compare photos side by side'));
    const g = el('div', 'grid');
    const cell = (label, value) => {
      const d = el('div');
      d.appendChild(el('span', null, label));
      d.appendChild(el('b', null, value));
      g.appendChild(d);
    };
    cell('Visits', String(b.visits));
    cell('Photos', String(b.frames));
    cell('Days seen', String(b.days));
    cell('First seen', date(b.firstSeen));
    cell('Last seen', date(b.lastSeen));
    c.appendChild(g);
  } else {
    c.appendChild(el('p', 'note', 'No sightings. Pick this deer on a visit in Review.'));
  }

  const form = el('form');
  const label = el('label', null, 'Notes');
  label.htmlFor = 'notes';
  const box = el('textarea');
  box.id = 'notes'; box.rows = 2; box.value = b.notes || '';
  box.placeholder = 'Antlers, scars, anything that tells this deer apart';
  const save = el('button', 'editor', 'Save notes');
  box.readOnly = VISITOR;
  save.type = 'submit';
  const said = el('span', 'note');
  said.setAttribute('role', 'status');
  box.oninput = () => { said.textContent = ''; };
  form.onsubmit = async e => {
    e.preventDefault();
    save.disabled = true;
    try {
      await api('PATCH', '/api/bucks/' + b.id, { notes: box.value });
      said.textContent = 'Saved.';
    } catch (err) { said.textContent = 'Not saved: ' + err.message; }
    save.disabled = false;
  };
  form.append(label, box, save, said);
  c.appendChild(form);
  return c;
}

/** Horizontal counts. The number is always written, so the bar is only a shape. */
function bars(rows) {
  const max = Math.max.apply(null, rows.map(r => r.n).concat([1]));
  const t = el('div', 'bars');
  for (const r of rows) {
    const row = el('div', 'bar');
    const nm = el('div', 'nm', r.name);
    if (r.sub) nm.appendChild(el('i', null, r.sub));
    const track = el('div', 'track');
    const fill = el('i');
    fill.style.width = (100 * r.n / max) + '%';
    track.appendChild(fill);
    row.append(nm, track, el('div', 'val', String(r.n)));
    t.appendChild(row);
  }
  return t;
}

function whereCard(b) {
  const c = card('Where');
  c.appendChild(bars(b.byCamera.map(x => ({ name: x.name, n: x.visits,
    sub: (x.property ? x.property + ', ' : '') + 'last ' + date(x.lastSeen) }))));
  return c;
}

const BAND = { dawn: 'Dawn', day: 'Daytime', dusk: 'Dusk', night: 'Night', unknown: 'Camera not on the map' };

function whenCard(b) {
  const c = card('When');
  c.appendChild(bars(b.byBand.map(x => ({ name: BAND[x.band], n: x.visits }))));
  c.appendChild(el('p', 'note', 'Dawn and dusk run an hour and a half either side of sunrise and sunset.'));
  if (b.byMonth.length > 1) {
    const h = el('h3', null, 'By month');
    c.appendChild(h);
    c.appendChild(bars(b.byMonth.map(x => ({ n: x.visits,
      name: new Date(x.month + '-15T12:00:00Z').toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) }))));
  }
  c.appendChild(el('p', 'caveat', 'Visits counted, not a rate. A month or an hour with no visits '
    + 'can mean the deer was elsewhere or that no camera was working.'));
  return c;
}

function conditions(s) {
  const bits = [];
  const w = s.conditions;
  if (w && w.tempF !== null) bits.push(Math.round(w.tempF) + '°F');
  if (w && w.windMph !== null) {
    bits.push('wind ' + (w.windDir === null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(w.windDir / 45) % 8] + ' ')
      + Math.round(w.windMph) + ' mph');
  }
  if (s.band !== 'unknown') bits.push(BAND[s.band].toLowerCase());
  if (s.sky) bits.push(s.sky.moon.phase + ' moon');
  return bits.join(' · ');
}

function historyCard(b) {
  const c = card('Every visit');
  let moved = false;
  const list = el('ol', 'log');
  for (const s of b.sightings) {
    const li = el('li');
    if (s.file) {
      const img = el('img');
      img.src = s.file; img.loading = 'lazy';
      img.alt = b.name + ' at ' + s.cameraName;
      const open = el('a'); open.href = '/compare#deer=' + b.id + '&photo=' + encodeURIComponent(s.photoId); open.setAttribute('aria-label', 'Look closer'); img.onerror = () => open.remove();
      open.appendChild(img); li.appendChild(open);
    }
    const t = el('div');
    t.appendChild(el('b', null, s.cameraName));
    t.appendChild(el('div', null, when(s.takenAt)));
    t.appendChild(el('div', 'sub', conditions(s)));
    const p = s.sincePrevious;
    if (p) {
      if (!p.sameCamera) moved = true;
      t.appendChild(el('div', 'sub', gap(p.minutes) + ' after the visit before'
        + (p.sameCamera ? ', same camera' : p.metres === null ? ', another camera' : ', ' + far(p.metres) + ' away')));
    }
    li.appendChild(t);
    if (s.file) li.appendChild(starButton(s.photoId));
    list.appendChild(li);
  }
  c.appendChild(list);
  if (moved) {
    c.appendChild(el('p', 'caveat', 'Distances are straight lines between cameras. '
      + 'Nothing photographed the way between.'));
  }
  return c;
}

window.addEventListener('hashchange', route);
route();
`;

export function bucksHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${headMeta}
<title>Deer — TrailCam</title>
<style>
  :root { --bg: #f6f7f5; --panel: #fff; --ink: #1a1c19; --muted: #5d6159;
          --line: #dcdfd8; --bad: #b3352b; --accent: #375a3f; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #14160f; --panel: #1d2018; --ink: #e8eae2; --muted: #9aa08f;
            --line: #2f3428; --bad: #e8776b; --accent: #8fbf9c; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
         font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  header { display: flex; align-items: baseline; gap: 6px 14px; flex-wrap: wrap;
           padding: 14px 18px; border-bottom: 1px solid var(--line); }
  header > b { font-size: 18px; }
  header nav { margin-left: auto; display: flex; gap: 14px; }
  a { color: var(--accent); text-decoration: none; font-size: 14px; }
  main { max-width: 760px; margin: 0 auto; padding: 16px 18px 60px;
         display: flex; flex-direction: column; gap: 14px; }
  .back { align-self: flex-start; padding: 4px 0; }
  .card { background: var(--panel); border: 1px solid var(--line);
          border-radius: 12px; padding: 16px 18px; }
  .card h1 { margin: 0 0 12px; font-size: 24px; line-height: 1.2; overflow-wrap: anywhere; }
  .namerow { display: flex; flex-wrap: wrap; gap: 0 12px; align-items: baseline; margin-bottom: 12px; }
  .namerow h1 { margin: 0; }
  .namerow button { margin: 0; padding: 4px 10px; }
  .rename { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0; width: 100%; }
  .rename input { flex: 1 1 200px; min-width: 0; font: inherit; font-size: 18px; color: inherit; background: var(--bg);
                  border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; }
  .rename button { padding: 8px 14px; }
  .rename .note { flex-basis: 100%; margin: 0; }
  .card h2 { margin: 0 0 12px; font-size: 16px; }
  .card h3 { margin: 18px 0 10px; font-size: 14px; }
  .note, .sub { color: var(--muted); font-size: 14px; }
  .note { margin: 10px 0 0; }
  .note.bad { color: var(--bad); }
  .caveat { margin: 14px 0 0; padding-top: 10px; border-top: 1px solid var(--line);
            color: var(--muted); font-size: 13px; }
  .list { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); }
  .points { display: flex; align-items: center; gap: 10px; margin: 0 0 12px; }
  .points label { margin: 0; } .points select { font: inherit; padding: 5px 8px; color: inherit; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; }
  .times { list-style: none; margin: 12px 0 0; padding: 0; } .times a { display: grid; grid-template-columns: 1fr auto; gap: 0 12px; padding: 10px 0; border-top: 1px solid var(--line); color: var(--ink); font-size: 16px; }
  .times i { grid-column: 1 / -1; font-style: normal; color: var(--muted); font-size: 14px; } .times span { font-weight: 650; } .times .ok { color: var(--accent); } .times .warn { color: var(--muted); }
  .near { margin: 0 0 8px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 8px 0; } .crop { color: inherit; text-decoration: none; min-width: 0; }
  .shot { display: block; overflow: hidden; aspect-ratio: 16 / 9; background: #000; border-radius: 8px; } .shot img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .crop .cap { display: block; color: var(--muted); font-size: 13px; margin-top: 4px; }
  .cmp { align-self: flex-start; display: inline-block; padding: 8px 14px; border: 1px solid var(--line); border-radius: 9px; background: var(--panel); margin-bottom: 4px; }
  .star { margin: 0 0 0 auto; align-self: flex-start; min-width: 44px; padding: 6px; font-size: 20px; line-height: 1; } .star[aria-pressed=true] { color: #b07a00; }
  .buck { display: flex; flex-direction: column; color: var(--ink); }
  .buck:hover { border-color: var(--accent); }
  .buck b { font-size: 18px; overflow-wrap: anywhere; }
  .buck span { color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); gap: 12px 16px; }
  .grid span { display: block; color: var(--muted); font-size: 13px; }
  .grid b { font-size: 18px; font-variant-numeric: tabular-nums; }
  form { margin-top: 16px; }
  label { display: block; font-size: 14px; margin-bottom: 4px; }
  textarea { width: 100%; font: inherit; color: inherit; background: var(--bg);
             border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; resize: vertical; }
  button { margin: 8px 10px 0 0; padding: 8px 14px; font: inherit; font-size: 14px; cursor: pointer;
           color: var(--ink); background: none; border: 1px solid var(--line); border-radius: 8px; }
  button:hover { border-color: var(--accent); }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bars { display: flex; flex-direction: column; gap: 9px; }
  .bar { display: grid; grid-template-columns: minmax(110px, 34%) 1fr 32px; gap: 10px;
         align-items: center; font-size: 14px; }
  .bar .nm { overflow-wrap: anywhere; }
  .bar .nm i { display: block; font-style: normal; color: var(--muted); font-size: 13px; }
  .bar .track { height: 10px; background: var(--bg); border-radius: 5px; overflow: hidden; }
  .bar .track i { display: block; height: 100%; background: var(--accent); border-radius: 5px; }
  .bar .val { text-align: right; font-variant-numeric: tabular-nums; }
  .log { list-style: none; margin: 0; padding: 0; }
  .log li { display: flex; gap: 14px; padding: 12px 0; border-top: 1px solid var(--line); }
  .log li:first-child { border-top: 0; padding-top: 0; }
  .log img { width: 120px; height: 80px; object-fit: cover; border-radius: 8px; flex: none; }
  @media (max-width: 480px) { .log img { width: 88px; height: 66px; } }
${shellStyles}</style>
</head>
<body>
<header>
  <b>Deer</b>
  ${navHtml('/bucks')}
</header>
<main id="main"><p class="note">Reading the sightings…</p></main>
<script>
${registerSnippet()}
${BROWSER}
</script>
</body>
</html>`;
}
