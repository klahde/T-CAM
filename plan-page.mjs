/**
 * plan-page.mjs — which stand, on a day you choose.
 *
 * /tonight answers for the next sit by the clock. This answers for any sit in
 * the forecast, and shows every stand rather than one: what is against it as
 * well as what is for it, with the forecast kept apart from what your own
 * cameras and sits have recorded.
 *
 * The day lives in the address (#2026-11-07-PM), so Back works.
 */

import { headMeta, navHtml, shellStyles } from './page-shell.mjs';
import { registerSnippet } from './offline.mjs';

const BROWSER = String.raw`
const main = document.getElementById('main'), bar = document.getElementById('days');
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
};
const card = heading => { const c = el('section', 'card'); if (heading) c.appendChild(el('h2', null, heading)); return c; };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const and = list => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
// A property date is a calendar day, never an instant to be moved between zones.
const dayName = (d, opt) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, opt || { weekday: 'long', month: 'long', day: 'numeric' });
const hourName = t => { const h = Number(t.slice(11, 13)); return (h % 12 || 12) + (h < 12 ? 'a' : 'p'); };
const clockOf = (ms, zone) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone || undefined });
const GRADE = { PRIME: 'ok', strong: 'ok', good: 'ok', fair: 'warn', poor: 'bad' };
const VERDICT = { sit: ['Sit', 'ok'], maybe: ['Maybe', 'warn'], skip: ['Skip', 'bad'], unknown: ['?', 'muted'] };
let weapon = '';       // '' is whatever the date calls for
let deer = '';         // the one you are after, or any
const link = (date, half) => '#' + date + '-' + half + (weapon ? '-' + weapon : '') + (deer ? '-deer' + deer : '');
const pill = (text, cls) => el('span', 'pill ' + cls, text);

let turn = 0;          // a slow answer must not draw over a later click

async function route() {
  const mine = ++turn;
  const m = location.hash.match(/^#(\d{4}-\d{2}-\d{2})-(AM|PM)(?:-(bow|rifle))?(?:-deer(\d+))?$/);
  weapon = m && m[3] || ''; deer = m && m[4] || '';
  let data, cached = null;
  try {
    const res = await fetch('/api/plan' + (m ? '?date=' + m[1] + '&window=' + m[2] + (m[3] ? '&weapon=' + m[3] : '') + (m[4] ? '&deer=' + m[4] : '') : ''));
    data = await res.json();
    if (res.status === 404 && m) { history.replaceState(null, '', location.pathname); return route(); }
    if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
    cached = res.headers.get('x-sw-cached-at');
  } catch (err) {
    if (mine !== turn) return;
    const c = card(null);
    c.appendChild(el('p', 'note bad', 'Could not read the plan: ' + err.message));
    return main.replaceChildren(c);
  }
  if (mine !== turn) return;
  drawDays(data);
  if (!data.sit) {
    const c = card('Nothing to plan yet');
    c.appendChild(el('p', 'note', data.note));
    return main.replaceChildren(c);
  }
  const parts = [wholeDay(data), halves(data), answer(data, cached)];
  data.stands.forEach((s, i) => parts.push(stand(s, i, data)));
  parts.push(foot(data));
  main.replaceChildren.apply(main, parts);
}

function drawDays(data) {
  const now = data.sit;
  const dates = [...new Set(data.days.map(d => d.date))].sort();
  const days = el('div', 'strip');
  for (const date of dates) {
    const sits = data.days.filter(d => d.date === date);
    // Keep the half of the day being looked at, where that day still has it.
    const to = sits.find(s => now && s.window === now.window) || sits[0];
    const a = el('a', 'day' + (now && now.date === date ? ' on' : ''));
    a.href = link(date, to.window);
    if (now && now.date === date) a.setAttribute('aria-current', 'date');
    a.append(el('span', null, dayName(date, { weekday: 'short' })), el('b', null, dayName(date, { month: 'short', day: 'numeric' })));
    days.appendChild(a);
  }
  const left = bar.firstChild ? bar.firstChild.scrollLeft : 0;
  bar.replaceChildren(days);
  days.scrollLeft = left;
  const on = days.querySelector('.on');
  if (on && (on.offsetLeft < days.scrollLeft || on.offsetLeft + on.offsetWidth > days.scrollLeft + days.clientWidth)) days.scrollLeft = on.offsetLeft - 20;
}

function halves(data) {
  const now = data.sit, halves = el('div', 'halves');
  for (const w of ['AM', 'PM']) {
    const s = data.days.find(d => d.date === now.date && d.window === w);
    if (!s) continue;
    const a = el('a', 'half' + (now.window === w ? ' on' : ''));
    a.href = link(s.date, w);
    if (now.window === w) a.setAttribute('aria-current', 'true');
    a.append(el('span', null, w === 'AM' ? 'Morning' : 'Evening'), pill(s.rating.toLowerCase(), GRADE[s.rating] || 'muted'));
    halves.appendChild(a);
  }
  return halves;
}

/** Bow or rifle, the date's own unless told otherwise. */
function carry(data) {
  const row = el('div', 'carry');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Hunting with');
  for (const w of ['bow', 'rifle']) {
    const b = el('button', data.weapon === w ? 'on' : null, cap(w));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(data.weapon === w));
    b.onclick = () => { weapon = w === data.usualWeapon ? '' : w; location.hash = link(data.sit.date, data.sit.window); };
    row.appendChild(b);
  }
  return row;
}

/** Which deer you are after. It marks the table and never changes a verdict. */
function afterRow(data) {
  const row = el('div', 'after'), label = el('label', null, 'After'), sel = el('select');
  label.htmlFor = sel.id = 'after';
  sel.appendChild(new Option('Any deer', ''));
  for (const b of data.deer) sel.appendChild(new Option(b.name, b.id));
  sel.value = data.after ? String(data.after.id) : '';
  sel.onchange = () => { deer = sel.value; location.hash = link(data.sit.date, data.sit.window); };
  row.append(label, sel);
  return row;
}

/** What his photos say, under the table it marks. */
function afterSay(a, d) {
  const box = el('div', 'his');
  box.appendChild(el('p', null, a.say));
  if (d && a.state === 'pattern') {
    const fits = [];
    d.blocks.forEach((b, i) => { if (!b.over) for (const s of d.stands) {
      const h = a.stands.find(x => x.id === s.id), v = s.cells[i].verdict;
      if (h && h.light[b.band] && (v === 'sit' || v === 'maybe')) fits.push(b.name.toLowerCase() + ', ' + s.name + (v === 'maybe' ? ' (maybe)' : ''));
    } });
    box.appendChild(el('p', 'best', fits.length ? 'For this deer: ' + fits.join('; ') + '.' : 'No time left this day suits both this deer and the wind.'));
  }
  for (const s of a.stands) { const p = el('p', 'say'); p.append(el('b', null, s.name + '. '), s.text); box.appendChild(p); }
  if (d && a.stands.some(x => x.light.dawn + x.light.day + x.light.dusk)) box.appendChild(el('p', 'note', 'In the table, seen means photographed there in that light: around dawn, in the daytime or around dusk.'));
  if (a.visits && !a.stands.length) box.appendChild(el('p', 'note', 'None of those photos were near a stand.'));
  if (a.blind.length) box.appendChild(el('p', 'note', 'No camera is near ' + and(a.blind) + ', so it cannot show this deer.'));
  const more = el('a', null, 'Best times for this deer'); more.href = '/bucks#' + a.id; box.appendChild(more);
  return box;
}

/** Every stand, every three hours, in one card. */
function wholeDay(data) {
  const c = card(null), head = el('div', 'head'), d = data.wholeDay;
  head.append(el('h2', null, dayName(data.sit.date)), carry(data));
  c.append(head);
  const md = x => dayName(x, { month: 'short', day: 'numeric' });
  if (data.usualWeapon === 'rifle') c.appendChild(el('p', 'note', 'Rifle week, ' + md(data.rifleWeek.from) + ' to ' + md(data.rifleWeek.to) + '. Everyone in the woods wears blaze orange or pink, bow hunters too.'));
  if (data.usualWeapon === 'rifle' && d && d.stands.some(s => s.type === 'ground-blind')) c.appendChild(el('p', 'note', 'On DNR land a ground blind needs 144 square inches of blaze orange or pink showing from every side.'));
  if (data.weapon === 'rifle') c.appendChild(el('p', 'note', 'With a rifle, a crosswind is workable, and how far you can see starts to matter.'));
  if (!d) {
    c.appendChild(el('p', 'note', data.wholeDayMissing ? 'The 3-hour suggestions start after the next sync.' : 'No 3-hour suggestions outside deer season.'));
    return c;
  }
  if (!d.stands.length) return c;
  if (data.deer.length) c.appendChild(afterRow(data));
  const t = el('table', 'blocks'), top = el('tr');
  top.appendChild(el('th', null, 'Stand'));
  for (const b of d.blocks) { const h = el('th', b.over ? 'over' : null); h.append(el('b', null, b.name), el('span', null, b.label)); h.scope = 'col'; top.appendChild(h); }
  const thead = el('thead'), body = el('tbody'); thead.appendChild(top);
  for (const s of d.stands) {
    const r = el('tr'), n = el('th', null, s.name); n.scope = 'row'; if (s.shelter) n.appendChild(el('small', null, s.typeLabel + ', ' + s.shelter)); r.appendChild(n);
    s.cells.forEach((x, i) => {
      const v = VERDICT[x.verdict], cell = el('td', d.blocks[i].over ? 'over' : null), p = el('span', 'cell ' + v[1], v[0]);
      p.title = cap(x.why);
      cell.append(p, el('small', null, (x.windFrom || '') + (x.feels === null ? '' : ' ' + x.feels + '°')));
      const his = data.after && data.after.stands.find(h => h.id === s.id), n = his && his.light[d.blocks[i].band];
      if (n) cell.appendChild(el('small', 'seen', n === 1 ? 'seen once' : 'seen ' + n + 'x'));
      r.appendChild(cell);
    });
    body.appendChild(r);
  }
  t.append(thead, body); c.appendChild(t);
  const best = d.blocks.filter(b => !b.over && b.best).map(b => b.name.toLowerCase() + ', ' + b.best.name + (b.best.verdict === 'maybe' ? ' (maybe)' : ''));
  c.appendChild(el('p', 'best', best.length ? 'Best stand: ' + best.join('; ') + '.' : d.blocks.every(b => b.over) ? 'Legal light is over for this day.' : 'Nothing worth sitting in what is left of this day.'));
  if (data.after) c.appendChild(afterSay(data.after, d));
  for (const s of d.stands) { const p = el('p', 'say'); p.append(el('b', null, s.name + '. '), s.line); c.appendChild(p); }
  c.appendChild(el('p', 'note', 'The letters are the wind. The degrees are how cold it feels in that kind of stand: wind chill in an open one, air temperature in a blind. The times of day come from deer studies, not from your cameras.'));
  return c;
}

function answer(data, cached) {
  const s = data.sit, d = data.decision, c = card(null);
  c.classList.add('answer');
  c.appendChild(el('p', 'note', dayName(s.date) + ', ' + (s.window === 'AM' ? 'morning' : 'evening')));
  const say = (title, text) => { c.appendChild(el('h1', null, title)); if (text) c.appendChild(el('p', null, text)); };
  if (d.kind === 'pick') {
    say(d.name, d.levelWith.length
      ? 'Level with ' + and(d.levelWith) + '. The scores are too close to choose between them, so go where you would rather sit.'
      : 'The best of your stands for this sit.');
    const top = data.stands.find(x => x.id === d.id);
    const turn = top.reasons.find(r => r.points < 0 && r.why.indexOf('the wind is wrong') === 0);
    if (turn) c.appendChild(el('p', 'warn', 'Watch the clock: ' + turn.why + '.'));
    if (d.unjudged.length) c.appendChild(el('p', 'note', and(d.unjudged) + (d.unjudged.length === 1 ? ' is' : ' are')
      + ' not in the running: it has no facing arrow or shooting lanes, so nothing says which winds suit ' + (d.unjudged.length === 1 ? 'it.' : 'them.')));
  } else if (d.kind === 'none-suit') {
    say('No stand suits this wind', 'A ' + s.windFrom + ' wind puts your scent where the deer are at every one. Another day, or another half of this one, may do better.');
  } else if (d.kind === 'unknown') {
    say('No stand to name yet', 'Wind decides it, and ' + and(d.unjudged) + (d.unjudged.length === 1 ? ' has' : ' have')
      + ' no facing arrow or shooting lanes. On the map, click a stand, then Edit stand, then pick which way it faces. What is already known is below.');
  } else say('No stands yet', 'Drop a pin on the map to add one.');

  const g = el('div', 'grid');
  const cell = (k, v) => { const x = el('div'); x.append(el('span', null, k), el('b', null, v)); g.appendChild(x); };
  cell('Wind', s.windFrom + (s.windSpeed == null ? '' : ' ' + Math.round(s.windSpeed) + ' mph'));
  cell('Temperature', s.temp == null ? 'unknown' : Math.round(s.temp) + '°F');
  if (s.rain > 0) cell('Rain or snow', s.rain.toFixed(2) + ' in');
  const h = s.hours;
  if (h && s.window === 'AM' && h.openLocal) cell('Legal light starts', h.openLocal);
  if (h && s.window === 'PM' && h.closeLocal) cell('Legal light ends', h.closeLocal);
  c.appendChild(g);
  const why = s.reasons.filter(r => r.points).sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).slice(0, 4);
  if (why.length) c.appendChild(more('Why this sit is rated ' + s.rating.toLowerCase(), reasons(why)));
  if (data.daysOut > 5) c.appendChild(el('p', 'note', 'This is ' + data.daysOut + ' days out. Wind direction that far ahead often changes, so look again the day before.'));
  if (cached) c.appendChild(el('p', 'note', 'No connection: this is the answer from ' + new Date(cached).toLocaleString() + '.'));
  return c;
}

function more(title, body, open) {
  const d = el('details');
  d.open = !!open;
  d.append(el('summary', null, title), body);
  return d;
}

function reasons(list) {
  const ul = el('ul', 'reasons');
  for (const r of list) {
    const li = el('li');
    li.append(el('span', 'pts ' + (r.points > 0 ? 'ok' : r.points < 0 ? 'bad' : 'muted'), r.points > 0 ? '+' + r.points : r.points < 0 ? '−' + -r.points : '·'),
      el('span', null, cap(r.why || r.reason)));
    ul.appendChild(li);
  }
  return ul;
}

function status(s) {
  if (s.huntable === null) return pill('wind not judged', 'muted');
  if (s.huntable === false) return pill('wrong wind', 'bad');
  if (s.windShare !== null && s.windShare < 1) return pill(s.windShare < 0.5 ? 'wind wrong most of it' : 'wind turns', 'warn');
  return pill('wind suits', 'ok');
}

/** The wind through the sit, an hour at a time. */
function hours(s) {
  const row = el('div', 'hours');
  row.setAttribute('role', 'list');
  row.setAttribute('aria-label', 'Wind hour by hour');
  for (const h of s.windHours) {
    const b = el('div', 'hour ' + (h.ok === null ? '' : h.ok ? 'ok' : 'bad'));
    b.setAttribute('role', 'listitem');
    b.append(el('span', null, hourName(h.time)), el('b', null, h.from), el('span', null, h.mph == null ? '' : Math.round(h.mph) + ' mph'));
    if (h.ok !== null) b.appendChild(el('i', null, h.ok ? 'suits' : 'wrong'));
    row.appendChild(b);
  }
  return row;
}

function stand(s, i, data) {
  const c = card(null), head = el('div', 'head');
  const picked = data.decision.kind === 'pick' && s.id === data.decision.id;
  if (picked) c.classList.add('pick');
  head.append(el('h2', null, s.name), status(s));
  if (s.shelter) head.appendChild(el('span', 'note', s.typeLabel + ', ' + s.shelter));
  // A number with no wind behind it would look like the others and is not one.
  if (s.huntable !== null) { const t = el('span', 'score', (s.total > 0 ? '+' : s.total < 0 ? '−' : '') + Math.abs(s.total)); t.title = 'Points for and against, added up'; head.appendChild(t); }
  c.appendChild(head);
  if (s.windHours.length) c.appendChild(hours(s));

  const inner = el('div');
  const group = (title, from) => {
    const list = s.reasons.filter(r => r.from === from).sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
    if (list.length) inner.append(el('h3', null, title), reasons(list));
  };
  group('Forecast, ground and walk-in', 'forecast');
  group('Your own cameras and sits', 'yours');
  inner.appendChild(el('h3', null, 'Named bucks near here, last 30 days'));
  if (!s.bucks.length) inner.appendChild(el('p', 'note', 'None in your confirmed tags.'));
  else {
    const ul = el('ul', 'reasons');
    for (const b of s.bucks) {
      const li = el('li'), t = el('span'), a = el('a', null, b.name);
      a.href = '/bucks#' + b.id;
      t.append(a, ': ' + plural(b.visits, 'visit') + ', ' + (b.inLight || 'none') + ' at ' + (data.sit.window === 'AM' ? 'dawn' : 'dusk')
        + '. Last seen ' + new Date(b.last).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' at ' + b.camera + '.');
      li.append(el('span', 'pts muted', '·'), t);
      ul.appendChild(li);
    }
    inner.appendChild(ul);
  }
  if (s.depart && isFinite(s.depart.leaveBy)) {
    inner.appendChild(el('h3', null, 'Getting there'));
    inner.appendChild(el('p', null, 'Leave by ' + clockOf(s.depart.leaveBy, data.sit.timezone) + (s.depart.walkKnown
      ? ' for a ' + Math.max(1, Math.round(s.depart.walkMinutes)) + ' minute walk and ' + s.depart.settleMin + ' to settle.'
      : ', which allows ' + s.depart.settleMin + ' minutes to settle but no walk, because none is drawn.')));
  }
  if (s.huntable !== null && s.confidence) inner.append(el('h3', null, cap(s.confidence.tier === 'none' ? 'no' : s.confidence.tier) + ' confidence in this placing'),
    el('p', 'note', cap(s.confidence.factors.join('; ')) + '.'));
  c.appendChild(more('Why', inner, picked || (data.decision.kind !== 'pick' && i === 0)));
  return c;
}

function foot(data) {
  const c = el('div');
  const p = t => c.appendChild(el('p', 'note', t));
  if (data.evidence.note) p(data.evidence.note);
  if (!data.hasTerrain) p('Thermals are left out until you press Terrain on the map once.');
  if (data.generatedAt) p('Forecast fetched ' + new Date(data.generatedAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) + '.');
  if (data.shootingHours && data.shootingHours.caveat) p(data.shootingHours.caveat);
  p('This weighs what is written down. It does not know what you do about the ground, and it promises no deer.');
  return c;
}

window.addEventListener('hashchange', () => { route(); });
route();
`;

export function planHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${headMeta}
<title>Plan a day — TrailCam</title>
<style>
  :root { --bg: #f6f7f5; --panel: #fff; --ink: #1a1c19; --muted: #5d6159; --line: #dcdfd8;
          --ok: #2f7d4f; --warn: #8f5710; --bad: #b3352b; --accent: #375a3f; --on: #fff; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #14160f; --panel: #1d2018; --ink: #e8eae2; --muted: #9aa08f; --line: #2f3428;
            --ok: #6bbb85; --warn: #e0a850; --bad: #e8776b; --accent: #8fbf9c; --on: #14160f; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  header { display: flex; align-items: baseline; gap: 6px 14px; flex-wrap: wrap; padding: 14px 18px; border-bottom: 1px solid var(--line); }
  header > b { font-size: 18px; }
  header nav { margin-left: auto; display: flex; gap: 14px; }
  a { color: var(--accent); text-decoration: none; }
  header a { font-size: 14px; }
  #days, main { max-width: 760px; margin: 0 auto; padding: 14px 18px 0; }
  main { padding-bottom: 60px; display: flex; flex-direction: column; gap: 14px; }
  .strip { position: relative; display: flex; gap: 8px; overflow-x: auto; padding-bottom: 8px; }
  .day, .half { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--ink); }
  .day { flex: 0 0 auto; padding: 6px 12px; text-align: center; line-height: 1.3; }
  .day span { display: block; font-size: 12px; color: var(--muted); }
  .day b { font-size: 14px; white-space: nowrap; }
  .halves { display: flex; gap: 8px; }
  .half { flex: 1; display: flex; justify-content: center; align-items: center; gap: 8px; padding: 9px; font-weight: 600; }
  .day.on, .half.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .carry { margin-left: auto; display: flex; }
  .carry button { min-height: 40px; padding: 0 16px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); font: inherit; font-size: 15px; cursor: pointer; }
  .carry button:first-child { border-radius: 10px 0 0 10px; } .carry button:last-child { border-radius: 0 10px 10px 0; border-left: 0; }
  .carry .on { background: var(--accent); color: var(--on); font-weight: 600; }
  .blocks { width: 100%; border-collapse: collapse; margin: 12px 0 4px; table-layout: fixed; }
  .blocks th, .blocks td { padding: 8px 3px 4px; text-align: center; vertical-align: top; overflow-wrap: anywhere; }
  .blocks thead b { display: block; font-size: 13px; } .blocks thead span { display: block; font-size: 12px; font-weight: 400; color: var(--muted); line-height: 1.25; }
  .blocks tbody tr > * { border-top: 1px solid var(--line); }
  .blocks th:first-child { text-align: left; font-size: 15px; width: 22%; }
  .blocks .cell { display: block; padding: 5px 0; border: 1px solid currentColor; border-radius: 8px; font-size: 14px; font-weight: 650; }
  .blocks small { color: var(--muted); font-size: 12px; } .blocks th small { display: block; font-weight: 400; line-height: 1.25; }
  .best { font-weight: 600; } .say { font-size: 15px; }
  .blocks .over { opacity: .45; }
  .blocks .seen { display: block; color: var(--accent); font-weight: 650; }
  .after { display: flex; align-items: center; gap: 10px; margin-top: 12px; } .after select { font: inherit; font-size: 16px; min-height: 40px; padding: 4px 10px; min-width: 0; color: inherit; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; }
  .his { border: 1px solid var(--accent); border-radius: 10px; padding: 10px 14px; margin: 12px 0; } .his p { margin: 0 0 8px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
  .card.pick { border-color: var(--accent); }
  h1 { margin: 2px 0 6px; font-size: 28px; line-height: 1.15; overflow-wrap: anywhere; }
  h2 { margin: 0; font-size: 18px; overflow-wrap: anywhere; }
  h3 { margin: 16px 0 6px; font-size: 14px; }
  p { margin: 6px 0; }
  .note { color: var(--muted); font-size: 14px; }
  .note.bad { color: var(--bad); }
  .head { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
  .score { margin-left: auto; font-size: 18px; font-weight: 650; font-variant-numeric: tabular-nums; }
  .pill { padding: 1px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; border: 1px solid currentColor; white-space: nowrap; }
  .ok { color: var(--ok); } .warn { color: var(--warn); } .bad { color: var(--bad); } .muted { color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px 16px; margin: 14px 0; }
  .grid span { display: block; color: var(--muted); font-size: 13px; }
  .hours { display: flex; gap: 6px; margin: 12px 0 4px; overflow-x: auto; }
  .hour { flex: 1 0 52px; text-align: center; padding: 6px 2px; border: 1px solid var(--line); border-top: 3px solid currentColor;
          border-radius: 8px; line-height: 1.3; color: var(--muted); }
  .hour.ok { color: var(--ok); } .hour.bad { color: var(--bad); }
  .hour span { display: block; font-size: 12px; color: var(--muted); }
  .hour b { font-size: 15px; color: var(--ink); }
  .hour i { font-style: normal; font-size: 12px; font-weight: 600; }
  summary { cursor: pointer; padding: 8px 0 2px; color: var(--accent); font-size: 14px; }
  .reasons { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; font-size: 15px; }
  .reasons li { display: flex; gap: 10px; align-items: baseline; overflow-wrap: anywhere; }
  .pts { flex: 0 0 2.2em; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
${shellStyles}</style>
</head>
<body>
<header>
  <b>Plan a day</b>
  ${navHtml('/plan')}
</header>
<div id="days"></div>
<main id="main"><p class="note">Weighing your stands…</p></main>
<script>
${registerSnippet()}
${BROWSER}
</script>
</body>
</html>`;
}
