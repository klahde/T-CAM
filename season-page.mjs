/** season-page.mjs — one fall on one page, and the photos you starred. #2026 picks the fall. */
import { registerSnippet } from './offline.mjs';
import { pageHtml } from './page-shell.mjs';

const SCRIPT = String.raw`
const local = t => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const what = t => t.name || (t.species !== 'deer' ? cap(t.species || 'animal') : t.sex && t.sex !== 'unknown' ? cap(t.sex) + (t.points ? ', ' + t.points + ' points' : '') : 'Deer');
let turn = 0, R = null, everything = false;
async function route() {
  const mine = ++turn, m = location.hash.match(/^#(\d{4})$/);
  try { const r = await api('GET', '/api/season' + (m ? '?year=' + m[1] : '')); if (mine === turn) { R = r; draw(); } }
  catch (err) { if (mine === turn) failed('add up the season', err); }
}

function draw() {
  const r = R, parts = [], head = card();
  head.appendChild(el('h1', null, 'Fall ' + r.year));
  if (r.years.length > 1) {
    const s = el('select'); s.setAttribute('aria-label', 'Which fall');
    for (const y of r.years) s.appendChild(new Option('Fall ' + y, y));
    s.value = r.year; s.onchange = () => { location.hash = s.value; }; head.appendChild(s);
  }
  head.appendChild(el('p', 'note', 'September through January' + (r.over ? '.' : ', so far.') + (r.waiting ? ' ' + plural(r.waiting, 'visit') + (r.waiting === 1 ? ' is' : ' are') + ' not reviewed yet and not counted here.' : '')));
  if (r.deer) {
    head.appendChild(grid([['Deer visits', String(r.deer)], ['Bucks', String(r.buck)], ['Does', String(r.doe)], ['Fawns', String(r.fawn)], ['Days with deer', String(r.daysSeen)], ['Sits', String(r.sits.count)]]));
    const a = el('a', null, 'Full season report'); a.href = '/reports#season-' + r.year + '-11-30'; head.appendChild(a);
  } else head.appendChild(el('p', null, 'No deer tagged this fall yet. Tag some in Review and they add up here.'));
  parts.push(head, stars(r));

  if (r.top.length) {
    const c = card('Deer you know'), g = el('div', 'deer');
    for (const b of r.top.slice(0, 12)) {
      const a = el('a', 'one'); a.href = '/bucks#' + b.id;
      if (b.file) { const i = el('img'); i.src = b.file; i.loading = 'lazy'; i.alt = ''; i.onerror = () => i.remove(); a.appendChild(i); }
      a.append(el('b', null, b.name), el('span', null, plural(b.visits, 'visit') + ' on ' + plural(b.days, 'day')), el('span', null, 'Last ' + md(b.last) + '. ' + and(b.cameras) + '.')); g.appendChild(a);
    }
    c.appendChild(g); parts.push(c);
  }
  if (r.big.length) {
    const c = card('Biggest days');
    c.append(bars(r.big.map(d => [md(d.day), d.visits, plural(d.visits, 'visit') + (d.bucks ? ', ' + plural(d.bucks, 'buck') : '') + (d.working ? ', ' + plural(d.working, 'camera') + ' working' : '')])),
      el('p', 'note', 'Visits you tagged. The same deer coming back counts again.'));
    parts.push(c);
  }
  const more = [];
  if (r.cameras.length > 1) more.push(r.cameras[0].name + ' had the most deer, ' + plural(r.cameras[0].visits, 'visit') + ' of ' + r.deer + '.');
  if (r.coldest) more.push('Coldest visit: ' + Math.round(r.coldest.tempF) + '°F at ' + r.coldest.camera + ', ' + local(r.coldest.at) + '.');
  if (r.windiest) more.push('Windiest visit: ' + Math.round(r.windiest.windMph) + ' mph at ' + r.windiest.camera + ', ' + local(r.windiest.at) + '.');
  const s = r.sits;
  if (s.count) more.push(plural(s.count, 'sit') + ' logged' + (s.counted ? ', ' + s.deer + ' deer seen on ' + (s.counted === s.count ? 'them' : 'the ' + s.counted + ' you counted') : '') + (s.harvested ? ', ' + s.harvested + ' taken' : '') + '.'
    + (s.best ? ' Best: ' + s.best.deer + ' deer' + (s.best.stand ? ' at ' + s.best.stand : '') + ', ' + md(s.best.date) + '.' : ''));
  else more.push('No sits logged this fall. Log them on the Journal page and the best one shows here.');
  const c = card('Worth remembering'), ul = el('ul', 'plain'); for (const m of more) ul.appendChild(el('li', null, m)); c.appendChild(ul); parts.push(c);
  main.replaceChildren.apply(main, parts);
}

function stars(r) {
  const c = card('Favorite photos'), list = everything ? r.stars : r.stars.filter(s => s.fall === r.year);
  if (!r.stars.length) { c.appendChild(el('p', 'note', 'None yet. Tap the star on a photo in Review, on a deer’s page or in Compare, and it is kept here.')); return c; }
  const g = el('div', 'album');
  list.forEach((p, i) => {
    const b = el('button'), im = el('img'); b.type = 'button'; im.src = p.file; im.loading = 'lazy'; im.alt = (p.tags.map(what).join(', ') || 'Photo') + ', ' + p.camera + ', ' + local(p.at);
    b.appendChild(im); b.onclick = () => big(list, i); g.appendChild(b);
  });
  if (!list.length) c.appendChild(el('p', 'note', 'None from this fall.'));
  c.appendChild(g);
  if (r.stars.length > r.starsHere) { const b = el('button', null, everything ? 'Just fall ' + r.year : 'Show all ' + r.stars.length); b.type = 'button'; b.onclick = () => { everything = !everything; draw(); }; c.appendChild(b); }
  return c;
}

function big(list, i) {
  const d = el('dialog', 'big'), im = el('img'), capt = el('p'), row = el('div', 'row'), off = el('button', 'editor');
  const b = (t, f) => { const x = el('button', null, t); x.type = 'button'; x.onclick = f; row.appendChild(x); return x; };
  const prev = b('Newer', () => go(i - 1)), next = b('Older', () => go(i + 1)); row.appendChild(off); off.type = 'button'; b('Close', () => d.close());
  let on = true, dirty = false;
  const go = n => { if (n < 0 || n >= list.length) return; i = n; const p = list[i]; on = true; im.src = p.file; im.alt = '';
    capt.textContent = [p.tags.map(what).join(', '), p.camera, local(p.at)].filter(Boolean).join('. ') + '.'; prev.disabled = !i; next.disabled = i === list.length - 1; off.textContent = 'Remove star'; };
  off.onclick = async () => { try { await api('POST', '/api/photos/' + encodeURIComponent(list[i].id) + '/star', { on: !on }); on = !on; dirty = true; off.textContent = on ? 'Remove star' : 'Put it back'; } catch (err) { capt.textContent = 'Not saved: ' + err.message; } };
  d.onkeydown = e => { if (e.key === 'ArrowLeft') go(i - 1); else if (e.key === 'ArrowRight') go(i + 1); };
  let x0 = null; im.draggable = false; im.onpointerdown = e => { x0 = e.clientX; }; im.onpointerup = e => { if (x0 !== null && Math.abs(e.clientX - x0) > 45) go(i + (e.clientX < x0 ? 1 : -1)); x0 = null; };
  d.onclick = e => { if (e.target === d) d.close(); };
  d.onclose = () => { d.remove(); if (dirty) route(); };
  d.append(im, capt, row); document.body.appendChild(d); go(i); d.showModal();
}
window.addEventListener('hashchange', route);
route();
`;

export const seasonHtml = () => pageHtml({ title: 'My season', here: '/season', register: registerSnippet(), script: SCRIPT, styles: `
  .album { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 6px; margin: 8px 0; }
  .album button { padding: 0; border: 0; border-radius: 8px; overflow: hidden; background: none; aspect-ratio: 4 / 3; }
  .album img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .deer { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
  .one { display: flex; flex-direction: column; color: var(--ink); text-decoration: none; } .one img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 8px; margin-bottom: 6px; } .one span { color: var(--muted); font-size: 14px; }
  .big { border: 0; border-radius: 12px; padding: 12px; max-width: min(1100px, 96vw); background: var(--panel); color: var(--ink); } .big::backdrop { background: rgba(10,12,8,.9); }
  .big img { display: block; max-width: 100%; max-height: 72vh; margin: 0 auto; border-radius: 8px; touch-action: pan-y pinch-zoom; }
  li { overflow-wrap: anywhere; }
  .bars { grid-template-columns: max-content minmax(30px, 1fr) minmax(0, max-content); }
` });
