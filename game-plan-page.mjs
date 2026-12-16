/**
 * game-plan-page.mjs — the whole property for one day, made to be printed.
 *
 * It shows where everything is, so only the owner can open it (visitors.mjs).
 */
import { registerSnippet } from './offline.mjs';
import { pageHtml } from './page-shell.mjs';

const SCRIPT = String.raw`
const WIND = { N: 'North', NE: 'Northeast', E: 'East', SE: 'Southeast', S: 'South', SW: 'Southwest', W: 'West', NW: 'Northwest' };
const LIGHT = { dawn: 'around dawn', day: 'in the daytime', dusk: 'around dusk', night: 'at night' };
let turn = 0;
async function route() {
  const mine = ++turn, m = location.hash.match(/^#(\d{4}-\d{2}-\d{2})$/);
  try { const d = await api('GET', '/api/gameplan' + (m ? '?date=' + m[1] : '')); if (mine === turn) draw(d); }
  catch (err) { if (mine === turn) failed('make the game plan', err); }
}

function draw(d) {
  const head = card(); head.classList.add('top');
  head.appendChild(el('h1', null, (d.opener ? 'Rifle opener, ' : d.weapon === 'rifle' ? 'Rifle week, ' : 'Bow day, ') + dayName(d.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })));
  if (!d.stands.length) { head.appendChild(el('p', null, 'No stands yet. Put one on the Map and this fills in.')); main.replaceChildren(head); return; }
  const row = el('div', 'row noprint'), pick = el('input'), go = el('button', 'primary', 'Print or save'); pick.type = 'date'; pick.value = d.date; pick.setAttribute('aria-label', 'Day');
  pick.onchange = () => { if (pick.value) location.hash = pick.value; }; go.type = 'button'; go.onclick = () => print(); row.append(pick, go); head.appendChild(row);
  if (d.light) head.append(grid([['Legal shooting starts', d.light.open], ['Sunrise', d.light.sunrise], ['Sunset', d.light.sunset], ['Legal shooting ends', d.light.close]]), el('p', 'note', d.light.note + ' Check the season dates there too.'));
  const days = Math.round((Date.parse(d.date) - Date.parse(d.today)) / 86400000);
  if (days >= 0 && days <= 13) { const a = el('a', 'noprint', 'See this day with its forecast'); a.href = '/plan#' + d.date; head.appendChild(a); }
  else if (days > 13) head.appendChild(el('p', 'note noprint', 'The forecast reaches this day two weeks ahead. Until then this covers every wind.'));
  main.replaceChildren(head, winds(d)); if (d.map.length) main.appendChild(mapCard(d));
  for (const s of d.stands) main.appendChild(standCard(s, d));
  main.appendChild(el('p', 'note', 'This sheet shows where your stands are, so keep it to yourself. Someone you share TrailCam with cannot open this page.'));
}

/** Which stand for which wind: the question asked at the truck. */
function winds(d) {
  const c = card('If the wind is from'), list = el('div', 'winds'); let pale = false;
  for (const w of d.winds) {
    const ok = w.stands.filter(s => s.fit === 'good'), side = w.stands.filter(s => s.fit === 'side'), said = el('div');
    ok.concat(side).forEach((s, i) => {
      if (i) said.append(', ');
      said.appendChild(el('b', s.walk === false || s.fit === 'side' ? 'warn' : 'ok', s.n + ' ' + s.name));
      const but = [s.fit === 'side' ? 'shoot to the side only' : '', s.walk === false ? 'walk in blows to the stand' : ''].filter(Boolean); if (but.length) { pale = true; said.append(' (' + but.join(', ') + ')'); }
    });
    if (!said.childNodes.length) said.appendChild(el('span', 'muted', 'None of your stands suit it'));
    list.append(el('b', null, WIND[w.from]), el('span', 'muted', w.share === null ? '' : w.share < 0.005 ? 'rare' : pct(w.share) + ' of fall days'), said);
  }
  c.appendChild(list);
  const none = d.stands.filter(s => s.windSource === 'none');
  if (none.length) c.appendChild(el('p', 'note', and(none.map(s => s.name)) + (none.length === 1 ? ' has' : ' have') + ' no good winds set. Set which way ' + (none.length === 1 ? 'it faces' : 'they face') + ' on the Map.'));
  if (pale) c.appendChild(el('p', 'note', 'A walk that blows to the stand puts your scent there before you sit. Come in another way on that wind if you can.'));
  return c;
}

function mapCard(d) {
  const c = card('Where things are'), ns = 'http://www.w3.org/2000/svg';
  d.map.forEach(m => {
    const pad = Math.max(60, (m.box[2] - m.box[0]) * 0.08), x = m.box[0] - pad, y = m.box[1] - pad, w = m.box[2] - m.box[0] + 2 * pad, h = m.box[3] - m.box[1] + 2.6 * pad, u = Math.max(w, h) / 100;
    const s = document.createElementNS(ns, 'svg'); s.setAttribute('viewBox', [x, y, w, h].join(' ')); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'Sketch of the property with numbered stands, walks in and cameras');
    const add = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text !== undefined) n.textContent = text; s.appendChild(n); return n; };
    for (const l of m.lines) add('polygon', { points: l.map(p => p.join()).join(' '), class: 'line', 'stroke-width': u * 0.5 });
    for (const l of m.walks) add('polyline', { points: l.map(p => p.join()).join(' '), class: 'walk', 'stroke-width': u * 0.6, 'stroke-dasharray': u * 1.6 + ' ' + u });
    m.cameras.forEach((k, i) => { const z = u * 1.3; add('rect', { x: k.at[0] - z, y: k.at[1] - z, width: 2 * z, height: 2 * z, class: 'cam' }); add('text', { x: k.at[0] + u * 2.2, y: k.at[1] + u * 1.1, 'font-size': u * 3.2, class: 'camname' }, String.fromCharCode(65 + i % 26)); });
    for (const k of m.stands) { add('circle', { cx: k.at[0], cy: k.at[1], r: u * 2.6, class: 'st' }); add('text', { x: k.at[0], y: k.at[1] + u * 1.2, 'font-size': u * 3.4, 'text-anchor': 'middle', class: 'stn' }, k.n); }
    const bar = [25, 50, 100, 200, 400, 800].filter(v => v < w * 0.4).pop() || 25, bx = x + u * 3, by = y + h - u * 2;
    add('path', { d: 'M' + bx + ' ' + by + 'h' + bar, class: 'bar', 'stroke-width': u * 0.7 }); add('text', { x: bx, y: by - u * 1.3, 'font-size': u * 3, class: 'camname' }, bar + ' yards');
    add('text', { x: x + w - u * 4, y: y + u * 8, 'font-size': u * 4, 'text-anchor': 'middle', class: 'camname' }, 'N'); add('path', { d: 'M' + (x + w - u * 4) + ' ' + (y + u * 1) + 'l' + u * 1.6 + ' ' + u * 3.4 + 'h' + -u * 3.2 + 'z', class: 'arrow' });
    c.appendChild(s);
    const key = m.stands.slice().sort((a, b) => a.n - b.n).map(k => k.n + ' ' + d.stands.find(q => q.n === k.n).name).concat(m.cameras.map((k, i) => String.fromCharCode(65 + i % 26) + ' ' + k.name));
    c.appendChild(el('p', 'note', 'Circles are stands, squares are cameras' + (m.walks.length ? ', dashed lines are walks in' : '') + '. ' + key.join(', ') + '.'));
  });
  return c;
}

function standCard(s, d) {
  const c = card(s.n + '. ' + s.name), dl = el('dl'), put = (k, v) => { if (v) dl.append(el('dt', null, k), el('dd', null, v)); };
  put('Type', s.kind + (s.shelter ? ', ' + s.shelter : ''));
  put('Good winds', s.winds.length === 16 ? 'Any' : s.winds.length ? s.winds.join(', ') + (s.windShare !== null ? '. The main wind on ' + pct(s.windShare) + ' of fall days.' : '') : 'Not set yet. Set which way it faces on the Map.');
  if (!s.walks.length) put('Walk in', 'None drawn. Add one on the Map to get a time to leave.');
  for (const w of s.walks) put('Walk in', (w.name ? w.name + ': ' : '') + w.yards + ' yards, about ' + plural(w.minutes, 'minute') + '.' + (w.leave ? ' Leave by ' + w.leave + ' to be still for ' + d.settle + ' minutes before legal light.' : '')
    + (w.dirty.length ? ' Your scent reaches the stand on a ' + w.dirty.join(', ') + ' wind.' : ' Your scent stays off the stand on any wind.'));
  const light = Object.keys(LIGHT).filter(k => s.light[k]).map(k => s.light[k] + ' ' + LIGHT[k]);
  put('Deer nearby', !s.cameras.length ? 'No camera within a quarter mile, so nothing is known.'
    : (s.visits ? plural(s.visits, 'visit') + ' you tagged in the last year' + (light.length ? ': ' + and(light) : '') + '.' : 'None tagged in the last year.') + ' ' + and(s.cameras) + (s.watched ? ' worked on ' + plural(s.watched, 'day') + '.' : s.cameras.length === 1 ? ' has no working days on record.' : ' have no working days on record.'));
  put('Deer you know', s.named.map(b => b.name + ' (' + b.visits + ')').join(', '));
  put('Food nearby', s.food.map(f => f.label + (f.yards ? ', ' + f.yards + ' yards ' + f.toward : ', right there')).join('. '));
  put('Notes', s.notes);
  c.appendChild(dl); return c;
}
window.addEventListener('hashchange', route);
route();
`;

export const gamePlanHtml = () => pageHtml({ title: 'Game plan', here: '/gameplan', register: registerSnippet(), script: SCRIPT, styles: `
  .winds { display: grid; grid-template-columns: max-content max-content 1fr; gap: 7px 14px; font-size: 15px; align-items: baseline; }
  svg { display: block; width: 100%; max-height: 60vh; background: var(--bg); border-radius: 8px; }
  .line { fill: none; stroke: var(--warn); } .walk { fill: none; stroke: var(--accent); } .cam { fill: var(--muted); } .st { fill: var(--accent); } .arrow { fill: var(--ink); }
  .stn { fill: var(--on); font-weight: 700; } .camname { fill: var(--ink); } .bar { stroke: var(--ink); fill: none; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 14px; margin: 0; font-size: 15px; } dt { color: var(--muted); } dd { margin: 0; overflow-wrap: anywhere; }
  @media (max-width: 700px) { .winds { grid-template-columns: max-content 1fr; } .winds > div { grid-column: 1 / -1; margin: -5px 0 5px; } dl { grid-template-columns: 1fr; gap: 0; } dd { margin-bottom: 8px; } }
  @media print {
    :root { --bg: #fff; --panel: #fff; --ink: #000; --muted: #444; --line: #bbb; --ok: #000; --warn: #000; --accent: #000; --on: #fff; }
    @page { margin: 12mm; } body { font-size: 12px; padding: 0 !important; } body > header, .noprint, .tabbar { display: none !important; }
    main { max-width: none; padding: 0; gap: 8px; display: block; } .card { border-radius: 0; border-width: 1px 0 0; padding: 8px 0; break-inside: avoid; } .top { border: 0; }
    h1 { font-size: 20px; } h2 { font-size: 15px; } .winds, dl { font-size: 12px; gap: 3px 12px; } svg { max-height: 85mm; } .note { font-size: 11px; } .grid { margin: 6px 0; grid-template-columns: repeat(4, 1fr); }
    .winds { grid-template-columns: max-content max-content 1fr; } .winds > div { grid-column: auto; margin: 0; } dl { grid-template-columns: 26mm 1fr; } dd { margin: 0; }
  }
` });
