/**
 * almanac-page.mjs — what a date is usually like here.
 *
 * Reads history.mjs. The day is in the address (#2026-11-07), so Back works.
 */
import { registerSnippet } from './offline.mjs';
import { pageHtml } from './page-shell.mjs';

const SCRIPT = String.raw`
const MOON = { 'new': '🌑', 'waxing crescent': '🌒', 'first quarter': '🌓', 'waxing gibbous': '🌔', 'full': '🌕',
  'waning gibbous': '🌖', 'last quarter': '🌗', 'waning crescent': '🌘' };
const f = v => v === null || v === undefined || !isFinite(v) ? '–' : Math.round(v) + '°';
const inch = v => v === null || v === undefined ? '–' : v < 0.005 ? '0' : v.toFixed(2);
const clock = ms => ms ? new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : 'not that day';
const shift = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
let turn = 0;

async function route() {
  const mine = ++turn, m = location.hash.match(/^#(\d{4}-\d{2}-\d{2})$/);
  try {
    const d = await api('GET', '/api/almanac' + (m ? '?date=' + m[1] : ''));
    if (mine === turn) draw(d);
  } catch (err) { if (mine === turn) failed('read the weather history', err); }
}

function picker(d) {
  const r = el('div', 'row');
  const go = (n, text) => { const b = el('button', null, text); b.type = 'button'; b.onclick = () => { location.hash = shift(d.date, n); }; return b; };
  const box = el('input'); box.type = 'date'; box.value = d.date; box.setAttribute('aria-label', 'Day');
  box.onchange = () => { if (box.value) location.hash = box.value; };
  r.append(go(-1, '‹ Before'), box, go(1, 'After ›'));
  return r;
}

function draw(d) {
  const parts = [], c = card();
  c.append(picker(d), el('h1', null, dayName(d.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })));
  const t = d.typical;
  if (!d.hasHistory) c.appendChild(el('p', 'note', 'No weather history yet. The next sync fetches it, once a camera is on the map.'));
  else if (t) {
    c.appendChild(el('p', null, 'Usually a high near ' + f(t.hiF) + ' and a low near ' + f(t.loF) + ', with wind most often from the '
      + t.winds[0].from + ' or ' + t.winds[1].from + '.'));
    c.appendChild(grid([['Warmest seen', f(t.warmest)], ['Coldest seen', f(t.coldest)], ['Days with rain or snow', pct(t.wet)],
      ['Snow on the ground', pct(t.snowOnGround)], ['Strongest wind, average day', Math.round(t.windMph) + ' mph'], ['Pressure', t.pressure === null ? '–' : t.pressure.toFixed(2) + ' in']]));
    c.appendChild(el('p', 'note', 'From ' + plural(t.days, 'day') + ' within ' + t.reach + ' days of this date, over ' + plural(t.years, 'year') + '.'));
  }
  for (const s of d.forecast) {
    const diff = t && s.temp !== null ? Math.round(s.temp - (t.hiF + t.loF) / 2) : null;
    c.appendChild(el('p', null, (s.window === 'AM' ? 'Morning' : 'Evening') + ' forecast: ' + f(s.temp) + ', ' + s.windFrom + ' '
      + Math.round(s.wind) + ' mph' + (diff === null ? '' : Math.abs(diff) < 4 ? ', about normal' : ', ' + Math.abs(diff) + '° ' + (diff > 0 ? 'warmer' : 'colder') + ' than an average hour here') + '.'));
  }
  parts.push(c);

  const mo = card('Moon');
  mo.appendChild(el('p', null, (MOON[d.moon.phase] || '') + ' ' + cap(d.moon.phase) + ', ' + pct(d.moon.illuminated) + ' lit. Rises ' + clock(d.moon.rise)
    + ', highest ' + clock(d.moon.high) + ', sets ' + clock(d.moon.set) + '.'));
  const strip = el('div', 'moons');
  for (const x of d.moons) { const a = el('a'); a.href = '#' + x.date; a.title = x.phase;
    a.append(el('span', null, md(x.date)), el('b', null, MOON[x.phase] || '')); a.setAttribute('aria-label', md(x.date) + ', ' + x.phase); strip.appendChild(a); }
  mo.append(strip, el('p', 'note', 'Calculated, so it is right for any date. It does not raise or lower any hunting score: studies of collared deer have not found the moon to matter much.'));
  parts.push(mo);

  if (d.sameDay.length) {
    const y = card(md(d.date) + ' in past years');
    y.appendChild(table(['Year', 'High', 'Low', 'Wind', 'Gust', 'Rain or melt', 'Snow', 'Moon'], d.sameDay.map(r => [r.day.slice(0, 4), f(r.hi_f), f(r.lo_f),
      r.wind_from || '–', r.gust_mph === null ? '–' : Math.round(r.gust_mph) + ' mph', inch(r.precip_in) + ' in', inch(r.snow_in) + ' in', (MOON[r.moon] || '') ])));
    parts.push(y);
  }
  if (d.seasons.length) {
    const s = card('Past hunting seasons');
    s.appendChild(table(['Season', 'Sep highs', 'Oct highs', 'Nov highs', 'First freeze', 'First snow', 'Rain', 'Top wind'], d.seasons.map(x => [
      String(x.year) + (x.complete ? '' : ' (part)'), f(x.hiF.sep), f(x.hiF.oct), f(x.hiF.nov), md(x.firstFreeze), md(x.firstSnow), x.rainIn.toFixed(1) + ' in', x.topWind || '–'])));
    s.appendChild(el('p', 'note', 'September through November. First snow means half an inch or more in a day.'));
    parts.push(s);
  }
  if (d.trust && d.trust.rows.length) {
    const k = card('How far ahead to trust the wind');
    k.appendChild(bars(d.trust.rows.map(r => [r.lead === 1 ? '1 day ahead' : r.lead + ' days ahead', r.windHeld, pct(r.windHeld)])));
    k.appendChild(el('p', 'note', 'How often the forecast wind was still within 45° when the day came, measured here over the last ' + d.trust.days
      + ' days. Temperature was off by about ' + d.trust.rows[0].tempOffF + '° a day ahead and ' + d.trust.rows[d.trust.rows.length - 1].tempOffF + '° at ' + d.trust.rows[d.trust.rows.length - 1].lead + ' days.'));
    parts.push(k);
  }
  if (d.hasHistory) {
    const w = card('Month by month');
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    w.appendChild(table(['', 'High', 'Low', 'Wet days', 'Snow cover', 'Top winds'], d.months.map(x => [names[x.month - 1], f(x.hiF), f(x.loF), pct(x.wet), pct(x.snowOnGround),
      x.winds.slice(0, 2).map(q => q.from + ' ' + pct(q.share)).join(', ')])));
    w.appendChild(el('p', 'note', 'Daily weather from ' + md(d.first) + ', ' + d.first.slice(0, 4) + ' to ' + md(d.last) + ', ' + d.last.slice(0, 4)
      + '. It comes from a weather model of the past on a grid a few miles across, so it describes the area, not one hollow.'));
    parts.push(w);
  }
  main.replaceChildren.apply(main, parts);
}
window.addEventListener('hashchange', route);
route();
`;

export const almanacHtml = () => pageHtml({ title: 'Weather history', here: '/almanac', register: registerSnippet(), script: SCRIPT,
  styles: `
  .moons { display: flex; gap: 4px; overflow-x: auto; margin: 10px 0; padding-bottom: 6px; }
  .moons a { flex: 0 0 auto; min-width: 54px; text-align: center; text-decoration: none; color: var(--muted); font-size: 12px; padding: 4px; }
  .moons b { display: block; font-size: 22px; line-height: 1.4; }
` });
