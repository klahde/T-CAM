/**
 * import-page.mjs — loading an SD card, in three steps: find it, see what it
 * would do, do it. Nothing is written until the second button.
 *
 * Works only on the computer TrailCam runs on, because the card is in THAT
 * computer; serve.mjs refuses everybody else and this page says so.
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
const card = heading => { const c = el('section', 'card'); if (heading) c.appendChild(el('h2', null, heading)); return c; };
const button = (text, go, cls) => { const b = el('button', cls || null, text); b.type = 'button'; b.onclick = go; return b; };
const plural = (n, w) => n.toLocaleString() + ' ' + w + (n === 1 ? '' : 's');
const date = iso => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
// A camera clock is shown as it reads, not moved to this computer's zone.
const clock = c => c ? c.slice(0, 10).replace(/:/g, '-') + ' ' + c.slice(11, 16) : 'no clock';

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}
const wrong = err => el('p', 'note bad', err.message.charAt(0).toUpperCase() + err.message.slice(1) + '.');

let cameras = [];

async function start() {
  try {
    const job = await api('GET', '/api/cards/job');
    if (job.running) return watch();
    const found = await api('GET', '/api/cards');
    cameras = found.cameras;
    const c = card('Find the card');
    c.appendChild(el('p', 'note', 'Put the SD card in this computer. TrailCam only reads it: nothing on the card is changed or deleted.'));
    const row = el('div', 'row');
    for (const p of found.cards) row.appendChild(button('Check the card in ' + p, () => check(p), 'main'));
    if (!found.cards.length) row.appendChild(el('span', 'note', 'No card found yet.'));
    row.appendChild(button('Look again', start));
    c.appendChild(row);
    const form = el('form');
    const id = 'folder';
    const label = el('label', null, 'Or a folder you copied a card into');
    label.htmlFor = id;
    const input = el('input');
    input.id = id; input.placeholder = 'C:\\Users\\you\\Pictures\\ridge card';
    const go = el('button', null, 'Check the folder');
    form.append(label, input, go);
    form.onsubmit = e => { e.preventDefault(); if (input.value.trim()) check(input.value.trim().replace(/^"|"$/g, '')); };
    c.appendChild(form);
    main.replaceChildren(c);
  } catch (err) {
    const c = card('Not available here');
    c.appendChild(wrong(err));
    main.replaceChildren(c);
  }
}

async function check(path, cameraId) {
  const c = card('Reading the card');
  c.appendChild(el('p', 'note', 'A full card can take a minute or two.'));
  main.replaceChildren(c);
  try { show(path, await api('POST', '/api/cards/check', { path, cameraId })); }
  catch (err) {
    c.replaceChildren(el('h2', null, 'Could not read it'), wrong(err), button('Back', start));
  }
}

const WHY = {
  'went-back': 'The camera clock jumped back, most likely when its battery died.',
  'future': 'The camera clock read a date that has not happened yet.',
  'before-setup': 'Dated before this camera was set up. They may be from somewhere else, or the clock was wrong.',
  'no-clock': 'These carry no date at all, so they cannot be placed. They stay on the card.',
};

function show(path, s) {
  const c = card(s.cameraName ? 'What is on it' : 'Whose card is it?');
  const pick = el('select');
  pick.id = 'camera';
  if (!s.cameraId) pick.appendChild(new Option('Choose the camera', ''));
  for (const k of cameras) pick.appendChild(new Option(k.name, k.id, false, k.id === s.cameraId));
  pick.onchange = () => { if (pick.value) check(path, pick.value); };
  const label = el('label', null, 'Camera this card came out of');
  label.htmlFor = pick.id;
  c.append(label, pick);
  const buttons = el('div', 'row');
  if (!s.cameraId) {
    c.appendChild(el('p', 'note', plural(s.found, 'photo') + ' found, but none of them match photos your cameras sent, so nothing says whose card it is.'));
    buttons.appendChild(button('Back', start));
    c.appendChild(buttons);
    return main.replaceChildren(c);
  }
  if (s.looksLike) {
    c.appendChild(el('p', 'note bad', 'This looks like the card from ' + s.looksLike.name + ': '
      + plural(s.looksLike.shared, 'photo') + ' on it match photos that camera sent. Choose ' + s.looksLike.name + ' above.'));
    buttons.appendChild(button('Back', start));
    c.appendChild(buttons);
    return main.replaceChildren(c);
  }
  c.appendChild(el('p', 'note', s.shared
    ? 'Matched by ' + plural(s.shared, 'photo') + ' this camera also sent.'
    : 'No photo on it matches one this camera sent, so please be sure of the camera.'));
  const grid = el('div', 'grid');
  for (const [n, v] of [['New photos', s.fresh.toLocaleString()], ['Already in TrailCam', s.have.toLocaleString()],
    ['Dates', s.from ? date(s.from) + ' to ' + date(s.to) : 'none'], ['Space needed', Math.ceil(s.bytes / 1e6).toLocaleString() + ' MB']]) {
    const d = el('div');
    d.append(el('span', null, n), el('b', null, v));
    grid.appendChild(d);
  }
  c.appendChild(grid);
  if (s.videos) c.appendChild(el('p', 'note', plural(s.videos, 'video') + ' will be left alone. TrailCam handles photos only.'));

  const answers = {};
  const go = button('', async () => {
    go.disabled = true;
    try { await api('POST', '/api/cards/import', { token: s.token, answers }); watch(); }
    catch (err) { go.disabled = false; buttons.after(wrong(err)); }
  }, 'main');
  const count = () => {
    const n = s.fresh + s.groups.reduce((t, g, i) => t + (answers[i] ? g.count : 0), 0);
    go.textContent = 'Import ' + plural(n, 'photo');
    go.hidden = n === 0;
  };
  s.groups.forEach((g, i) => {
    const box = el('div', 'held');
    box.appendChild(el('b', null, plural(g.count, 'photo') + ' held back'));
    box.appendChild(el('p', 'note', WHY[g.why] + (g.from ? ' The clock read ' + clock(g.from) + (g.count > 1 ? ' to ' + clock(g.to) : '') + '.' : '')));
    if (g.why !== 'no-clock') {
      if (g.after || g.before) box.appendChild(el('p', 'note', 'By file number they were taken '
        + (g.after ? 'after ' + date(g.after) : '') + (g.after && g.before ? ' and ' : '') + (g.before ? 'before ' + date(g.before) : '') + '.'));
      const what = el('select');
      what.setAttribute('aria-label', 'What to do with these photos');
      what.append(new Option('Leave them on the card', ''), new Option('I know when the first one was taken', 'at'), new Option('The date is right, import them', 'as-is'));
      const at = el('input');
      at.type = 'datetime-local'; at.hidden = true;
      at.setAttribute('aria-label', 'When the first one was taken');
      what.onchange = at.onchange = () => {
        at.hidden = what.value !== 'at';
        answers[i] = what.value === 'at' ? (at.value ? new Date(at.value).toISOString() : null) : what.value || null;
        count();
      };
      box.append(what, at);
    }
    c.appendChild(box);
  });
  count();
  if (!s.fresh && !s.groups.length) c.appendChild(el('p', 'note', 'Everything on this card is already in TrailCam.'));
  buttons.append(go, button('Back', start));
  c.appendChild(buttons);
  main.replaceChildren(c);
}

async function watch() {
  const c = card('Importing');
  const bar = el('progress');
  const say = el('p', 'note', 'Starting. Leave the card in.');
  say.setAttribute('role', 'status');
  c.append(bar, say);
  main.replaceChildren(c);
  for (;;) {
    let job;
    try { job = await api('GET', '/api/cards/job'); } catch (err) { say.textContent = 'TrailCam stopped answering. Run the import again to finish it.'; return; }
    if (job.total) { bar.max = job.total; bar.value = job.done; say.textContent = job.done.toLocaleString() + ' of ' + plural(job.total, 'photo') + '. Leave the card in.'; }
    if (!job.running) return finish(job);
    await new Promise(r => setTimeout(r, 500));
  }
}

function finish(job) {
  const r = job.result;
  const c = card(r && !r.error ? 'Done' : 'It stopped early');
  if (r) c.appendChild(el('p', null, plural(r.imported, 'photo') + ' imported.'
    + (r.days ? ' ' + plural(r.days, 'day') + ' now known to be days this camera was running.' : '')));
  if (!r || r.error) c.appendChild(wrong(new Error((r ? r.error : job.error) + '. What was copied is safe. Check the card again to finish')));
  else c.appendChild(el('p', 'note', 'Weather for these dates fills in at the next sync. The photos are waiting in Review.'));
  const row = el('div', 'row');
  const a = el('a', 'go', 'Review the photos');
  a.href = '/review';
  row.append(a, button('Load another card', start));
  c.appendChild(row);
  main.replaceChildren(c);
}

start();
`;

export function importHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
${headMeta}
<title>Load an SD card — TrailCam</title>
<style>
  :root { --bg: #f6f7f5; --panel: #fff; --ink: #1a1c19; --muted: #5d6159;
          --line: #dcdfd8; --bad: #b3352b; --accent: #375a3f; --on: #fff; color-scheme: light dark; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #14160f; --panel: #1d2018; --ink: #e8eae2; --muted: #9aa08f;
            --line: #2f3428; --bad: #e8776b; --accent: #8fbf9c; --on: #14160f; }
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body { margin: 0; background: var(--bg); color: var(--ink);
         font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  header { display: flex; align-items: baseline; gap: 6px 14px; flex-wrap: wrap;
           padding: 14px 18px; border-bottom: 1px solid var(--line); }
  header > b { font-size: 18px; }
  header nav { margin-left: auto; display: flex; gap: 14px; }
  a { color: var(--accent); text-decoration: none; font-size: 14px; }
  main { max-width: 640px; margin: 0 auto; padding: 16px 18px 60px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
  .card h2 { margin: 0 0 12px; font-size: 18px; }
  .note { color: var(--muted); font-size: 14px; margin: 8px 0; }
  .note.bad { color: var(--bad); }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 16px; }
  form { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--line); }
  label { display: block; font-size: 14px; margin-bottom: 4px; }
  input, select { width: 100%; font: inherit; color: inherit; background: var(--bg); margin-bottom: 10px;
                  border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
  button, .go { padding: 9px 15px; font: inherit; font-size: 14px; cursor: pointer; color: var(--ink);
                background: none; border: 1px solid var(--line); border-radius: 8px; }
  button:hover { border-color: var(--accent); }
  button.main, .go { background: var(--accent); border-color: var(--accent); color: var(--on); font-weight: 600; }
  button:disabled { opacity: .5; cursor: default; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px 16px; margin: 14px 0; }
  .grid span { display: block; color: var(--muted); font-size: 13px; }
  .grid b { font-variant-numeric: tabular-nums; }
  .held { margin-top: 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 8px; }
  progress { width: 100%; height: 12px; accent-color: var(--accent); }
${shellStyles}</style>
</head>
<body>
<header>
  <b>Load an SD card</b>
  ${navHtml('/import')}
</header>
<main id="main"><p class="note">Looking for a card…</p></main>
<script>
${registerSnippet()}
${BROWSER}
</script>
</body>
</html>`;
}
