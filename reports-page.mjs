/**
 * reports-page.mjs — alerts, the day's pick in season, and the totals.
 *
 * The range and the last day are in the address (#week-2026-11-07), so Back
 * works and a report can be bookmarked.
 */
import { registerSnippet } from './offline.mjs';
import { pageHtml } from './page-shell.mjs';

const SCRIPT = String.raw`
const RANGES = { week: ['Week', 7], month: ['30 days', 30], season: ['Season', 365] };
const shift = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const f = v => v === null || v === undefined ? '–' : Math.round(v) + '°';
const clock = h => (h % 12 || 12) + (h < 12 ? ' AM' : ' PM');
let turn = 0;

async function route() {
  const mine = ++turn, m = location.hash.match(/^#(week|month|season)(?:-(\d{4}-\d{2}-\d{2}))?$/);
  const q = new URLSearchParams({ range: m ? m[1] : 'week' });
  if (m && m[2]) q.set('end', m[2]);
  try {
    const got = await Promise.all([api('GET', '/api/reports?' + q), api('GET', '/api/alerts'), api('GET', '/api/pick')]);
    if (mine === turn) draw(got[0], got[1], got[2]);
  } catch (err) { if (mine === turn) failed('read the reports', err); }
}

/** Alerts on this phone. The permission can only be asked for by a tap, and an iPhone allows it only from the home-screen icon. */
function phoneAlerts() {
  const c = el('div', 'phone editor'), said = el('p', 'note'), go = el('button', 'primary', 'Turn on alerts on this device'), off = el('button', null, 'Turn off');
  said.setAttribute('role', 'status'); go.type = off.type = 'button'; go.hidden = off.hidden = true;
  const row = el('div', 'row'); row.append(go, off);
  c.append(el('h3', null, 'Pop-up alerts'), said, row);
  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);
  const icon = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const bytes = k => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
  let reg = null, sub = null;
  const show = text => {
    const no = Notification.permission === 'denied';
    said.textContent = text || (no ? 'This device is set to block them. Turn them on for TrailCam in its Settings, under Notifications, then come back here.'
      : sub ? 'On for this device. New alerts pop up after each sync.' : 'Off for this device.');
    go.hidden = no; go.textContent = sub ? 'Send a test' : 'Turn on alerts on this device'; off.hidden = !sub;
  };
  if (iphone && !icon) { said.textContent = 'To get alerts here, open TrailCam from its icon on your home screen. No icon yet? Tap Share, then Add to Home Screen.'; return c; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { said.textContent = 'This browser cannot show them.'; return c; }
  go.onclick = async () => {
    go.disabled = off.disabled = true; let text = ''; said.textContent = 'One moment\u2026';
    try {
      // Asked first, before anything else is waited for, or the tap no longer counts.
      if (await Notification.requestPermission() !== 'granted') throw new Error('this device did not allow alerts');
      const { key } = await api('GET', '/api/push');
      // A new address is now and then refused at first. A second one works.
      for (let n = 0; ; n++) {
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
        if (!(await api('POST', '/api/push', sub.toJSON())).again) break;
        await sub.unsubscribe(); sub = null;
        if (n === 2) throw new Error('the alert service refused this device. Try again in a few minutes');
        await new Promise(r => setTimeout(r, 1500));
      }
      text = 'On. A test is on its way, and should show in a few seconds.';
    } catch (err) { text = 'That did not work: ' + err.message + '.'; }
    go.disabled = off.disabled = false; show(text);
  };
  off.onclick = async () => {
    go.disabled = off.disabled = true; let text = '';
    try { await api('DELETE', '/api/push', { endpoint: sub.endpoint }); await sub.unsubscribe(); sub = null; } catch (err) { text = 'Still on: ' + err.message + '.'; }
    go.disabled = off.disabled = false; show(text);
  };
  said.textContent = 'Checking\u2026';
  navigator.serviceWorker.ready.then(async r => {
    reg = r; sub = await r.pushManager.getSubscription(); show();
    // The computer may have been restored from a backup since: tell it again, quietly.
    if (sub) api('POST', '/api/push', Object.assign(sub.toJSON(), { quiet: true })).then(async a => {
      if (a.again) { await sub.unsubscribe(); sub = null; show('Alerts stopped reaching this device. Turn them on again.'); }
    }).catch(() => {});
  }).catch(err => { said.textContent = 'Could not check: ' + err.message; });
  return c;
}

function alertsCard(a) {
  const c = card('Alerts');
  const fresh = a.alerts.filter(x => !x.seen_at), old = a.alerts.filter(x => x.seen_at);
  if (!fresh.length) c.appendChild(el('p', 'note', 'Nothing new. The daily sync checks the cameras, the forecast and new photos, and adds what it finds here.'));
  const list = el('ul', 'plain');
  const row = (x, done) => {
    const li = el('li', 'alert' + (x.level === 'warn' && !done ? ' hot' : ''));
    const t = el('div');
    const name = el(x.href ? 'a' : 'b', null, x.title);
    if (x.href) name.href = x.href;
    t.append(name, el('div', 'note', x.body || ''));
    li.appendChild(t);
    if (!done) {
      const b = el('button', 'editor', 'Got it'); b.type = 'button';
      b.setAttribute('aria-label', 'Got it: ' + x.title);
      b.onclick = async () => { b.disabled = true; try { await api('POST', '/api/alerts/seen', { id: x.id }); route(); } catch (err) { b.disabled = false; b.textContent = 'Try again'; } };
      li.appendChild(b);
    }
    return li;
  };
  for (const x of fresh) list.appendChild(row(x, false));
  c.appendChild(list);
  if (old.length) {
    const d = el('details'), l = el('ul', 'plain');
    d.appendChild(el('summary', 'note', plural(old.length, 'older alert') + ' still true'));
    for (const x of old) l.appendChild(row(x, true));
    d.appendChild(l); c.appendChild(d);
  }
  const which = el('details', 'editor'), said = el('p', 'note');
  said.setAttribute('role', 'status');
  which.appendChild(el('summary', 'note', 'Choose what to be told about'));
  for (const k of a.kinds) {
    const l = el('label', 'tick'), b = el('input'); b.type = 'checkbox'; b.checked = k.on;
    b.onchange = async () => {
      b.disabled = true;
      try { await api('POST', '/api/alerts/kinds', { kind: k.key, on: b.checked }); said.textContent = b.checked ? 'On. It starts with the next sync.' : 'Off.'; }
      catch (err) { b.checked = !b.checked; said.textContent = 'Not saved: ' + err.message; }
      b.disabled = false;
    };
    l.append(b, k.label); which.appendChild(l);
  }
  which.append(said, el('p', 'note', 'Backups and a failed sync are always reported.'));
  c.appendChild(which);
  c.appendChild(phoneAlerts());
  const kept = Object.entries(a.backups || {}).filter(x => x[1].at).map(x => x[0] + ' on ' + new Date(x[1].at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  c.appendChild(el('p', 'note', kept.length ? 'Last backed up to ' + kept.join(', and to ') + '.' : 'Not backed up yet. The next sync does it, into a folder called TrailCam Backup in your user folder.'));
  return c;
}

let updates = null;
/** The newest version, when the owner asks for it. Nothing is drawn on a copy that cannot update itself. */
function updateCard() {
  const c = card('App updates'), said = el('p', 'note', 'Checking\u2026'), go = el('button', 'primary', 'Update now');
  c.classList.add('editor'); c.hidden = true; go.type = 'button'; go.hidden = true; said.setAttribute('role', 'status'); c.append(said, go);
  let was = null;
  const look = async () => {
    try {
      const u = await api('GET', '/api/update'); if (!u.can) return;
      c.hidden = false; was = u.now; go.hidden = !u.ready; go.textContent = 'Update now';
      said.textContent = u.ready ? 'A new version is ready: ' + u.what + '.' : 'You have the newest version.';
    } catch (err) { c.hidden = false; go.hidden = false; go.textContent = 'Check again'; said.textContent = 'Could not check for a new version: ' + err.message + '.'; }
  };
  go.onclick = async () => {
    if (go.textContent === 'Check again') { look(); return; }
    go.disabled = true; said.textContent = 'Updating. This takes about a minute. Your photos and tags are not touched.';
    try {
      const r = await api('POST', '/api/update');
      if (!r.updated) { go.disabled = false; look(); return; }
      go.hidden = true;
      if (!r.restarts) { said.textContent = 'Updated. Close TrailCam on the computer and start it again.'; return; }
      said.textContent = 'Updated. TrailCam is starting again\u2026';
      for (let i = 0; i < 40; i++) {
        await new Promise(ok => setTimeout(ok, 3000));
        const h = await fetch('/api/health', { cache: 'no-store' }).then(x => x.json()).catch(() => null);
        if (h && h.build && r.sha.startsWith(h.build.commit)) { location.reload(); return; }
      }
      said.textContent = 'It is taking longer than usual to start. Open TrailCam again in a few minutes.';
    } catch (err) { go.disabled = false; said.textContent = 'Not updated: ' + err.message + '.'; }
  };
  look(); return c;
}

function pickCard(p) {
  if (!p.pick) return null;
  const c = card((p.pick.today ? 'Today, ' : 'Next, ') + dayName(p.pick.date));
  c.append(el('p', 'big', p.line.title), el('p', null, p.line.body));
  if (p.pick.why.length) c.appendChild(el('p', 'note', 'Why: ' + p.pick.why.join('; ') + '.'));
  const a = el('a', null, 'See every stand for that sit'); a.href = '/plan#' + p.pick.date + '-' + p.pick.window;
  c.appendChild(a);
  return c;
}

function nav(r) {
  const c = card(), chips = el('div', 'row');
  for (const k of Object.keys(RANGES)) {
    const b = el('button', r.range === k ? 'primary' : null, RANGES[k][0]); b.type = 'button';
    b.setAttribute('aria-pressed', String(r.range === k));
    b.onclick = () => { location.hash = k + '-' + r.end; };
    chips.appendChild(b);
  }
  const step = (n, text) => { const b = el('button', null, text); b.type = 'button'; b.onclick = () => { location.hash = r.range + '-' + shift(r.end, n * RANGES[r.range][1]); }; return b; };
  const later = step(1, 'Later ›'); later.disabled = r.end >= r.today;
  chips.append(step(-1, '‹ Earlier'), later);
  const print = el('button', null, 'Print'); print.type = 'button'; print.onclick = () => window.print();
  chips.appendChild(print);
  c.append(chips, el('h1', null, r.range === 'season' ? r.from.slice(0, 4) + ' season' : md(r.from) + ' to ' + md(r.to)));
  return c;
}

/** A copy for someone else. Made ready before the press, as a phone only shares at once. */
function shareCard(r) {
  const c = card('Send this report to someone'), ticks = {}, go = el('button', 'primary', 'Get the copy'), said = el('p', 'note');
  c.classList.add('editor'); go.type = 'button'; said.setAttribute('role', 'status');
  c.appendChild(el('p', 'note', 'The copy never has locations, photos, notes, sits or weather in it. Nothing is sent until you choose who gets it.'));
  let file = null, ask = 0;
  const ready = async () => {
    const mine = ++ask; file = null; go.disabled = true; said.textContent = '';
    try {
      const got = await api('GET', '/api/reports/share?' + new URLSearchParams({ range: r.range, end: r.end, cameras: ticks.cameras.checked ? '1' : '0', deer: ticks.deer.checked ? '1' : '0' }));
      if (mine === ask) { file = new File([got.html], got.name, { type: 'text/html' }); go.disabled = false; }
    } catch (err) { if (mine === ask) said.textContent = 'Could not make the copy: ' + err.message; }
  };
  for (const [k, text] of [['cameras', 'Include camera names'], ['deer', 'Include names of deer']]) {
    const l = el('label', 'tick'), b = ticks[k] = el('input'); b.type = 'checkbox'; b.onchange = ready; l.append(b, text); c.appendChild(l);
  }
  go.onclick = async () => {
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; }
    }
    const a = el('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    said.textContent = 'Saved as ' + file.name + ' in your downloads.';
  };
  c.append(go, said); ready();
  return c;
}

function draw(r, a, p) {
  const parts = [alertsCard(a)], pk = pickCard(p), c = nav(r);
  if (pk) parts.unshift(pk);
  if (!r.watched && !r.deer) {
    c.appendChild(el('p', 'note', 'No camera is known to have been working in this stretch, so there is nothing to add up.'));
  } else {
    c.appendChild(grid([['Deer visits', String(r.deer)], ['Bucks', String(r.buck)], ['Does', String(r.doe)], ['Fawns', String(r.fawn)], ['Days watched, all cameras', String(r.watched)]]));
    if (r.unsorted) { const q = el('p', 'note', plural(r.unsorted, 'visit') + ' of those ' + (r.unsorted === 1 ? 'does' : 'do') + ' not say buck or doe. '); const l = el('a', null, 'Sort them'); l.href = '/review#sort'; q.appendChild(l); c.appendChild(q); }
    c.appendChild(el('p', 'note', r.watchedBefore
      ? 'The stretch before had ' + plural(r.deerBefore, 'deer visit') + ' over ' + plural(r.watchedBefore, 'watched day') + '.'
      : 'No camera was being watched in the stretch before, so there is nothing to compare with.'));
    if (r.unreviewed) { const q = el('p', 'warn', plural(r.unreviewed, 'visit') + ' not tagged yet, so not counted here. '); const l = el('a', null, 'Review'); l.href = '/review'; q.appendChild(l); c.appendChild(q); }
  }
  parts.push(c);

  if (r.cameras.length) {
    const k = card('Cameras');
    k.appendChild(table(['Camera', 'Deer visits', 'Per 100 hours', 'Days working', 'Days down'], r.cameras.map(x => [x.name, String(x.visits), x.rate === null ? 'too few hours' : x.rate.toFixed(1), String(x.liveDays), String(x.downDays)])));
    parts.push(k);
  }
  if (r.seasons) {
    const k = card('Bow and rifle');
    const row = (name, x) => [name, String(x.visits), x.rate === null ? 'too few hours' : x.rate.toFixed(1), String(Math.round(x.hours))];
    k.append(table(['Season', 'Deer visits', 'Per 100 hours', 'Hours watched'], [row('Bow', r.seasons.bow), row('Rifle week', r.seasons.rifle)]),
      el('p', 'note', 'Rifle week is ' + md(r.rifleWeek.from) + ' to ' + md(r.rifleWeek.to) + '. Bow is September to November without it. Compare the rates, not the visits: rifle week is only nine days. The rut is fading by then too, so a drop is not all down to hunters.'));
    parts.push(k);
  }
  if (r.deer) {
    const h = card('Time of day');
    const rows = [];
    for (let i = 0; i < 24; i += 2) rows.push([clock(i), r.hours[i] + r.hours[i + 1]]);
    h.append(bars(rows), el('p', 'note', 'Deer visits in each two hours, by the sun rather than the clock.'));
    parts.push(h);
  }
  if (r.named.length) {
    const n = card('Deer you know'), l = el('ul', 'plain');
    for (const b of r.named) { const li = el('li'), x = el('a', null, b.name); x.href = '/bucks#' + b.id;
      li.append(x, document.createTextNode(': ' + plural(b.visits, 'visit') + ' at ' + and(b.cameras) + ', last ' + new Date(b.last).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))); l.appendChild(li); }
    n.appendChild(l); parts.push(n);
  }
  const others = Object.keys(r.species);
  if (others.length) { const o = card('Other animals'); o.appendChild(bars(others.map(k => [cap(k), r.species[k]]).sort((x, y) => y[1] - x[1]))); parts.push(o); }
  if (r.weather) {
    const w = card('Weather');
    w.appendChild(grid([['Average high', f(r.weather.hiF)], ['Average low', f(r.weather.loF)], ['Rain or melt', r.weather.precipIn.toFixed(2) + ' in'], ['Snow', r.weather.snowIn.toFixed(1) + ' in']]));
    if (r.weather.usualHiF !== null) w.appendChild(el('p', 'note', 'Usual for these dates: high ' + f(r.weather.usualHiF) + ', low ' + f(r.weather.usualLoF) + '.'));
    parts.push(w);
  }
  if (r.sits.n) { const s = card('Your sits'); s.appendChild(el('p', null, plural(r.sits.n, 'sit') + ' logged, ' + (r.sits.deer === null ? 'deer not recorded.' : plural(r.sits.deer, 'deer').replace('deers', 'deer') + ' seen.'))); parts.push(s); }
  if (r.watched || r.deer) parts.push(shareCard(r));
  parts.push(updates = updates || updateCard());
  main.replaceChildren.apply(main, parts);
}
window.addEventListener('hashchange', route);
route();
`;

export const reportsHtml = () => pageHtml({ title: 'Reports', here: '/reports', register: registerSnippet(), script: SCRIPT,
  styles: `
  .alert { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 10px 0; border-top: 1px solid var(--line); }
  .alert:first-child { border-top: 0; }
  .alert.hot a, .alert.hot b { color: var(--warn); }
  .alert a { font-weight: 600; }
  .alert button { flex: none; }
  .phone [hidden] { display: none; } .phone { margin-top: 12px; }
  .tick { display: flex; align-items: center; gap: 10px; min-height: 40px; } .tick input { width: 20px; height: 20px; margin: 0; flex: none; }
  details { margin-top: 8px; } summary { cursor: pointer; padding: 6px 0; }
  .big { font-size: 21px; font-weight: 650; line-height: 1.25; }
  @media print { .pgnav, .tabbar, button { display: none !important; } .card { break-inside: avoid; } body { padding: 0; } }
` });
