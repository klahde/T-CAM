/**
 * page-shell.mjs — what every page shares: how it behaves on a phone, and how
 * you get from one to the next.
 *
 * On a wide screen the links run along the top. On a phone they are a bar along
 * the bottom, where a thumb is, clear of the home indicator. The map has one too,
 * so there is a way back from every screen: an app pinned to the home screen has
 * no Back button of its own.
 *
 * Three iPhone rules are set here once, because each is invisible on a desktop:
 *   - a text box under 16px makes Safari zoom the page in and leave it there
 *   - the home-screen icon must be a PNG; an SVG is silently ignored
 *   - viewport-fit=cover draws under the notch, so the edges pay it back
 */

export const PAGES = [
  ['/', 'Map'], ['/tonight', 'Tonight'], ['/plan', 'Plan a day'], ['/review', 'Review'],
  ['/bucks', 'Deer'], ['/season', 'My season'], ['/gameplan', 'Game plan'], ['/reports', 'Reports'], ['/food', 'Deer food'], ['/spots', 'New spots'], ['/almanac', 'Weather history'],
  ['/journal', 'Journal'], ['/import', 'Load a card'],
];
const ON_BAR = ['/', '/tonight', '/plan', '/review'];
const SHORT = { '/plan': 'Plan' };

export const headMeta = `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-180.png">
<meta name="apple-mobile-web-app-title" content="TrailCam">
<meta name="format-detection" content="telephone=no">`;

/** Wide: every link. Phone: four, and More. Plain markup, so it works before any script. */
export const navHtml = here => `<nav class="pgnav" aria-label="Pages">${PAGES.map(p => link(p, here)).join('')}</nav>
${tabbarHtml(here)}`;

const link = ([href, name], here, short) =>
  `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${short ? SHORT[href] ?? name : name}</a>`;

/** The phone's bar alone, for the map, whose own top bar carries the wide links. */
export function tabbarHtml(here) {
  const rest = PAGES.filter(([h]) => !ON_BAR.includes(h));
  const inMore = rest.some(([h]) => h === here);
  return `<nav class="tabbar" aria-label="Pages">${PAGES.filter(([h]) => ON_BAR.includes(h)).map(p => link(p, here, true)).join('')}
<details class="more"><summary${inMore ? ' class="here"' : ''}>More</summary><div>${rest.map(p => link(p, here)).join('')}</div></details></nav>`;
}

// Colours come from the page's own variables where it has them.
export const shellStyles = `
  .pgnav { margin-left: auto; display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 14px; }
  .pgnav a, .tabbar a { color: var(--accent); text-decoration: none; }
  .pgnav a[aria-current] { color: var(--ink); font-weight: 650; }
  .tabbar { display: none; }
  /* Someone the owner shared this with: they see it all and can change none of it. */
  .visitor .editor, .visitor .pgnav [href="/review"], .visitor .tabbar [href="/review"], .visitor [href="/import"], .visitor [href="/gameplan"] { display: none !important; }
  .visitor body > header > b::after, .visitor #topbar h1::after { content: 'View only'; margin-left: 8px; padding: 0 8px; border: 1px solid currentColor;
           border-radius: 999px; font: 600 11px/1.4 ui-sans-serif, system-ui, sans-serif; vertical-align: middle; white-space: nowrap; opacity: .8; }
  .count { display: inline-block; min-width: 18px; margin-left: 5px; padding: 1px 5px; border-radius: 9px; text-align: center;
           background: #b3352b; color: #fff; font: 700 11px/16px ui-sans-serif, system-ui, sans-serif; }
  html { -webkit-text-size-adjust: 100%; }
  button, a, summary, select, input { touch-action: manipulation; }
  @media (max-width: 700px) {
    .pgnav { display: none; }
    .tabbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 40; display: flex;
              background: var(--panel); border-top: 1px solid var(--line);
              padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
    .tabbar > a, .tabbar summary { flex: 1 1 0; display: flex; align-items: center; justify-content: center;
              min-height: 50px; font: 600 13px/1 ui-sans-serif, system-ui, sans-serif; color: var(--muted); cursor: pointer; }
    .tabbar > a[aria-current], .tabbar summary.here { color: var(--accent); box-shadow: inset 0 2px 0 var(--accent); }
    .tabbar .more { flex: 1 1 0; }
    .tabbar summary { list-style: none; }
    .tabbar summary::-webkit-details-marker { display: none; }
    .tabbar .more > div { position: absolute; right: 8px; bottom: calc(100% + 8px); min-width: 190px; max-height: calc(100dvh - 80px); overflow-y: auto;
              background: var(--panel); border: 1px solid var(--line); border-radius: 12px;
              box-shadow: 0 8px 26px rgba(0,0,0,.3); }
    .tabbar .more > div a { display: block; padding: 13px 16px; font-size: 16px; border-bottom: 1px solid var(--line); }
    .tabbar .more > div a:last-child { border-bottom: 0; }
    .tabbar .more > div a[aria-current] { color: var(--ink); font-weight: 650; }
    body { padding-bottom: calc(52px + env(safe-area-inset-bottom)); }
    body > header { padding-top: max(14px, env(safe-area-inset-top)); }
    input:not([type=checkbox]):not([type=radio]):not([type=range]), select, textarea { font-size: 16px !important; }
    button, select, input:not([type=checkbox]):not([type=radio]):not([type=range]) { min-height: 40px; }
  }
`;

/** The look of the newer pages. */
export const baseStyles = `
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
  a { color: var(--accent); }
  main { max-width: 760px; margin: 0 auto; padding: 14px 18px 60px; display: flex; flex-direction: column; gap: 14px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; min-width: 0; }
  h1 { margin: 2px 0 6px; font-size: 26px; line-height: 1.2; overflow-wrap: anywhere; }
  h2 { margin: 0 0 8px; font-size: 18px; }
  h3 { margin: 16px 0 6px; font-size: 14px; }
  p { margin: 6px 0; }
  .note { color: var(--muted); font-size: 14px; }
  .ok { color: var(--ok); } .warn { color: var(--warn); } .bad { color: var(--bad); } .muted { color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 12px 16px; margin: 12px 0; }
  .grid span { display: block; color: var(--muted); font-size: 13px; }
  .grid b { font-size: 17px; }
  .scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; font-variant-numeric: tabular-nums; }
  th, td { text-align: right; padding: 7px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  th { color: var(--muted); font-weight: 600; }
  th:first-child, td:first-child { text-align: left; padding-left: 0; }
  button, .button { font: 600 15px/1.2 inherit; font-family: inherit; padding: 9px 14px; border-radius: 9px; border: 1px solid var(--line);
           background: var(--panel); color: var(--ink); cursor: pointer; text-decoration: none; display: inline-block; }
  button.primary { background: var(--accent); color: var(--on); border-color: var(--accent); }
  button:disabled { opacity: .55; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  input, select { font: inherit; padding: 7px 9px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--ink); }
  .bars { display: grid; grid-template-columns: max-content 1fr max-content; gap: 5px 10px; align-items: center; font-size: 14px; }
  .bars i { display: block; height: 10px; border-radius: 5px; background: var(--accent); min-width: 2px; }
  ul.plain { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;

/** Helpers for a page's own script. */
export const baseScript = String.raw`
const main = document.getElementById('main');
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text; return n; };
const card = heading => { const c = el('section', 'card'); if (heading) c.appendChild(el('h2', null, heading)); return c; };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const and = list => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
const dayName = (d, opt) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, opt || { weekday: 'long', month: 'long', day: 'numeric' });
const md = d => d ? dayName(d, { month: 'short', day: 'numeric' }) : 'none';
const pct = x => Math.round(x * 100) + '%';
const grid = cells => { const g = el('div', 'grid'); for (const [k, v] of cells) { const d = el('div'); d.append(el('span', null, k), el('b', null, v)); g.appendChild(d); } return g; };
const bars = rows => { const b = el('div', 'bars'), top = Math.max.apply(null, rows.map(r => r[1]).concat([0.0001]));
  for (const [name, n, said] of rows) { const i = el('i'), t = el('div'); i.style.width = Math.max(0, n / top * 100) + '%'; t.appendChild(i);
    b.append(el('span', null, name), t, el('span', 'muted', said === undefined ? String(n) : said)); } return b; };
const table = (heads, rows) => { const w = el('div', 'scroll'), t = el('table'), h = el('tr');
  for (const x of heads) h.appendChild(el('th', null, x)); t.appendChild(h);
  for (const r of rows) { const tr = el('tr'); for (const x of r) tr.appendChild(el('td', null, x)); t.appendChild(tr); }
  w.appendChild(t); return w; };
async function api(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.error) || 'HTTP ' + res.status);
  return data;
}
const failed = (what, err) => { const c = card(); c.appendChild(el('p', 'note bad', 'Could not ' + what + ': ' + err.message)); main.replaceChildren(c); };
`;

export const pageHtml = ({ title, here, script, styles = '', register = '' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${headMeta}
<title>${title} — TrailCam</title>
<style>${baseStyles}${shellStyles}${styles}</style>
</head>
<body>
<header><b>${title}</b>${navHtml(here)}</header>
<main id="main"><p class="note">Loading…</p></main>
<script>
${register}
${baseScript}
${script}
</script>
</body>
</html>`;
