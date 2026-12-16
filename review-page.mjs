/**
 * review-page.mjs — the screen where photos become data.
 *
 * Everything downstream depends on this one: buck identity, movement patterns,
 * and the camera-activity term in the stand ranking all rest on somebody having
 * looked at a frame and said what was in it. So the whole design is about
 * making that cheap to do, because a review screen that is tedious does not get
 * used and the data never arrives.
 *
 * Three decisions carry most of the weight:
 *
 * 1. You tag a VISIT, not a photo. These cameras fire two frames per trigger,
 *    and a deer working through a spot sets off several triggers — six frames
 *    of one animal. Tagging per photo would mean labelling it six times, which
 *    is the fastest way to make someone stop.
 *
 * 2. "Nothing here" is a real answer and is recorded as one. An empty visit
 *    that has been looked at and an empty visit nobody has opened are different
 *    facts, and the analysis has to tell them apart or it will read every
 *    unreviewed frame as evidence of no deer.
 *
 * 3. It is keyboard-first. D, T, N, arrows, Enter. A season's photos is
 *    thousands of frames; a mouse round trip per frame is the difference
 *    between an evening's work and never finishing.
 *
 * 4. Nobody has to come here. auto-tag.mjs tags each visit after a sync, and those
 *    tags count on every page. They say so on screen, and the first thing you
 *    change, or "Looks right", makes the visit yours. The camera's own words are
 *    still shown apart, as the record of what it said.
 *
 * A separate page from the dashboard on purpose: this is a task you sit down to
 * do, not something to glance at beside a map.
 */

import { registerSnippet } from './offline.mjs';
import { headMeta, navHtml, shellStyles } from './page-shell.mjs';
import { browserSource as phashSource } from './phash.mjs';

const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

// Embedded the same way the dashboard does it: inside a JSON script block, with
// the closing-tag sequence broken up so a camera or buck named "</script>"
// cannot end the block early and inject markup.
const jsonBlock = obj => JSON.stringify(obj).replace(/</g, '\\u003c');

export function reviewHtml({ species = [], bucks = [], remaining = 0, unsorted = 0 } = {}) {
  const payload = jsonBlock({ species, bucks, remaining, unsorted });
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
${headMeta}
<title>Review photos — TrailCam</title>
<style>
  :root {
    --bg: #10140f; --panel: #1a201a; --line: #2c3529; --ink: #e8efe4;
    --muted: #93a08c; --accent: #7fb069; --ok: #77c66e; --warn: #d9a441; --bad: #d76b6b;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
         font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, sans-serif; }
  header { display: flex; align-items: baseline; gap: 16px; flex-wrap: wrap;
           padding: 14px 20px; border-bottom: 1px solid var(--line); }
  header h1 { margin: 0; font-size: 17px; }
  header a { color: var(--accent); text-decoration: none; font-size: 13px; }
  .count { color: var(--muted); font-size: 13px; }
  .count b { color: var(--ink); } .count[hidden] { display: none !important; }
  main { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 18px;
         padding: 18px 20px; align-items: start; }
  @media (max-width: 860px) { main { grid-template-columns: 1fr; } }

  .stage { background: #000; border: 1px solid var(--line); border-radius: 10px;
           overflow: hidden; position: relative; }
  .stage img { display: block; width: 100%; height: auto; max-height: 68vh;
               object-fit: contain; background: #000; }
  .stage .missing { padding: 60px 20px; text-align: center; color: var(--muted); }
  .frames { display: flex; gap: 6px; padding: 8px; overflow-x: auto;
            border-top: 1px solid var(--line); background: var(--panel); }
  .frames button { flex: 0 0 auto; width: 76px; height: 52px; padding: 0; cursor: pointer;
                   border: 2px solid transparent; border-radius: 5px; overflow: hidden;
                   background: #000; }
  .frames button.on { border-color: var(--accent); }
  .under { margin-top: 8px; } .under button { font: 600 14px/1 inherit; font-family: inherit; color: var(--ink); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px 14px; cursor: pointer; } .is .cmp { color: var(--accent); font-size: 13px; padding: 6px 0; }
  .frames img { width: 100%; height: 100%; object-fit: cover; display: block; }

  .side { display: flex; flex-direction: column; gap: 14px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px;
          padding: 14px; }
  .card h2 { margin: 0 0 4px; font-size: 14px; }
  .card .sub { color: var(--muted); font-size: 12px; }
  .keys { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
  .keys button { padding: 10px 8px; cursor: pointer; font: 600 13px/1.2 inherit;
                 background: var(--bg); color: var(--ink); border: 1px solid var(--line);
                 border-radius: 7px; text-align: left; }
  .keys button:hover { border-color: var(--accent); }
  .keys button kbd { display: block; font-size: 10px; color: var(--muted);
                     font-family: inherit; letter-spacing: .06em; margin-top: 2px; }
  .keys button.wide { grid-column: 1 / -1; }
  .keys button.primary { background: var(--accent); color: #10240f; border-color: var(--accent); }
  .keys button.primary kbd { color: #23401c; }

  .tags { list-style: none; margin: 8px 0 0; padding: 0; }
  .tags li { display: flex; align-items: center; gap: 8px; padding: 6px 0;
             border-top: 1px solid var(--line); font-size: 13px; }
  .tags li:first-child { border-top: 0; }
  .tags .what { flex: 1; }
  .tags .buck { color: var(--accent); font-weight: 600; }
  .tags button { background: none; border: 0; color: var(--bad); cursor: pointer;
                 font-size: 15px; padding: 0 4px; }
  .tags li { flex-wrap: wrap; }
  .tags .is { flex: 1 0 100%; display: flex; flex-wrap: wrap; gap: 6px; padding-bottom: 4px; }
  .tags .is button { font: 600 13px/1 inherit; font-family: inherit; color: var(--ink); background: var(--bg);
                     border: 1px solid var(--line); border-radius: 999px; padding: 7px 12px; }
  .tags .is button[aria-pressed=true] { background: var(--accent); color: #10240f; border-color: var(--accent); }
  .tags .is select { width: auto; flex: 1 1 120px; min-width: 0; }
  .tags .is form { display: flex; gap: 6px; flex: 1 0 100%; }
  .sortbar { grid-column: 1 / -1; background: var(--panel); border: 1px solid var(--accent); border-radius: 10px; padding: 10px 14px; font-size: 14px; }
  .sortbar button { font: inherit; font-weight: 600; background: none; border: 0; color: var(--accent); cursor: pointer; padding: 4px 0; text-decoration: underline; }
  .sub.auto { margin: 4px 0 0; font-size: 13px; }
  .sortbar a { color: var(--accent); font-weight: 600; }
  .empty { color: var(--muted); font-size: 13px; font-style: italic; }
  @media (hover: none) { .keys button kbd { display: none; } .keys button { min-height: 46px; } .toast { bottom: calc(70px + env(safe-area-inset-bottom)); } }

  .suggest { margin-top: 10px; padding: 9px 10px 10px; border: 1px dashed var(--line);
             border-radius: 7px; }
  .suggest .who { font-size: 10px; color: var(--muted); text-transform: uppercase;
                  letter-spacing: .08em; }
  .suggest button { display: block; width: 100%; margin-top: 6px; padding: 8px 9px;
                    cursor: pointer; font: 600 13px/1.3 inherit; text-align: left;
                    background: var(--bg); color: var(--ink);
                    border: 1px solid var(--line); border-radius: 6px; }
  .suggest button:hover { border-color: var(--accent); }
  .suggest .word { margin-top: 6px; font-size: 12px; color: var(--muted); }
  .suggest .note { margin-top: 7px; font-size: 11px; color: var(--muted); font-style: italic; }

  label { display: block; font-size: 12px; color: var(--muted); margin: 10px 0 3px; }
  select, input { width: 100%; padding: 7px 9px; font: inherit; font-size: 13px;
                  color: var(--ink); background: var(--bg); border: 1px solid var(--line);
                  border-radius: 6px; }
  .done { text-align: center; padding: 60px 20px; color: var(--muted); }
  .done h2 { color: var(--ink); }
  .toast { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%);
           background: var(--panel); border: 1px solid var(--line); border-radius: 8px;
           padding: 9px 14px; font-size: 13px; box-shadow: 0 4px 18px rgba(0,0,0,.5); }
  .toast.bad { border-color: var(--bad); color: var(--bad); }
  .history { grid-column: 1 / -1; }
  .history-row { display:flex; align-items:center; gap:12px; padding:8px 0; border-top:1px solid var(--line); }
  .history-row .detail { flex:1; min-width:0; }
  .history-row button { padding:7px 10px; cursor:pointer; color:var(--ink); background:var(--bg); border:1px solid var(--line); border-radius:6px; }
${shellStyles}</style>

<header>
  <h1>Review photos</h1>
  <span class="count" id="count"></span>
  ${navHtml('/review')}
</header>

<main id="main"></main>

<script type="application/json" id="data">${payload}</script>
<script>
${registerSnippet()}
${phashSource('PHASH')}
const D = JSON.parse(document.getElementById('data').textContent);
const mainEl = document.getElementById('main');
const countEl = document.getElementById('count');

let queue = [];        // visits still to look at
let recentlyReviewed = [];
let visit = null;      // the one on screen
let frame = 0;         // which photo of it
let bucks = D.bucks || [];
let busy = false;
let STARS = new Set(); // photos kept as favorites
let sorting = location.hash === '#sort';     // going back over deer tagged before buck and doe existed
addEventListener('hashchange', () => { sorting = location.hash === '#sort'; loadQueue(); });

async function rankBucksForVisit(v) {
  if (!v) return;
  try {
    bucks = await api('GET', '/api/bucks?camera=' + encodeURIComponent(v.camera_id)
      + '&at=' + encodeURIComponent(v.started_at));
  } catch { /* the order is a convenience; losing it must not stop a review */ }
}

/** "20 min before sunset", from a signed count of minutes after it. */
function fromEvent(min, name) {
  const n = Math.abs(min);
  const span = n < 60 ? n + ' min' : Math.floor(n / 60) + ' h ' + (n % 60) + ' min';
  return span + (min < 0 ? ' before ' : ' after ') + name;
}

/** The weather in one line, or a plain reason there is none. */
function weatherLine(c) {
  if (c.status === 'no-location') return 'No weather: this camera has no place on the map yet.';
  const w = c.conditions;
  if (!w) return 'No weather recorded for this hour yet. The next sync asks for it.';
  const bits = [];
  if (w.tempF !== null) bits.push(Math.round(w.tempF) + '\\u00b0F');
  if (w.windMph !== null) {
    const from = w.windDir === null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(w.windDir / 45) % 8] + ' ';
    bits.push('wind ' + from + Math.round(w.windMph) + ' mph');
  }
  if (w.pressureInHg !== null) {
    const d = c.trends.pressureInHg[3];
    bits.push(w.pressureInHg.toFixed(2) + ' in'
      + (d === null ? '' : d >= 0.02 ? ' rising' : d <= -0.02 ? ' falling' : ' steady'));
  }
  if (w.precipIn > 0) bits.push(w.precipIn.toFixed(2) + ' in precip');
  return bits.join(', ');
}

/** Sun and moon in one line. Worked out, so it is there even without weather. */
function skyLine(sky) {
  const bits = [];
  const s = sky.sun;
  if (s && s.minutesAfterSunrise !== null) {
    bits.push(Math.abs(s.minutesAfterSunrise) <= Math.abs(s.minutesAfterSunset)
      ? fromEvent(s.minutesAfterSunrise, 'sunrise') : fromEvent(s.minutesAfterSunset, 'sunset'));
  }
  bits.push(sky.moon.phase + ' moon' + (sky.moon.phase === 'new' ? '' : ', ' + Math.round(sky.moon.illuminated * 100) + '% lit')
    + (sky.moon.up === undefined ? '' : sky.moon.up ? ', up' : ', down'));
  return bits.join(' \\u00b7 ');
}

/** Whether the day after is in, in words rather than a status code. */
function windowLine(c) {
  if (c.status === 'no-location') return '';
  if (c.status === 'complete') return 'Weather held for the day before and the day after.';
  return c.observedHours + ' of ' + c.expectedHours + ' hours held for the day either side'
    + (c.afterPending ? '; the day after is still coming in.' : '.');
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
};

function toast(msg, bad) {
  document.querySelector('.toast')?.remove();
  const t = el('div', 'toast' + (bad ? ' bad' : ''), msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), bad ? 5000 : 1800);
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error((data && data.error) || ('request failed: ' + res.status));
  return data;
}

async function loadQueue() {
  const data = await api('GET', sorting ? '/api/visits?unsorted=1&limit=50' : '/api/visits?unreviewed=1&limit=50');
  queue = data.visits;
  D.unsorted = data.unsorted;
  D.remaining = data.remaining;
  D.sorted = data.sorted;
  D.auto = await api('GET', '/api/auto').catch(() => null);
  const history = await api('GET', '/api/recently-reviewed?limit=50');
  recentlyReviewed = history.visits || [];
  visit = queue[0] || null;
  if (visit) {
    await rankBucksForVisit(visit);
  }
  frame = 0;
  render();
}

const when = iso => {
  if (!iso) return 'time unknown';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
    + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

/** What the app did by itself, how often it is right, and the switch. */
function autoBar() {
  const bar = el('div', 'sortbar'), a = D.auto;
  if (!a) { bar.hidden = true; return bar; }
  const one = D.sorted === 1;
  bar.append(el('b', null, a.on ? 'New photos are tagged for you. ' : 'Automatic tags are off. '),
    a.on ? (D.sorted ? D.sorted + (one ? ' visit was' : ' visits were') + ' tagged by the app. Checking ' + (one ? 'it' : 'them') + ' is up to you. ' : 'You never have to open this page. ') : 'New photos wait here for you. ');
  if (a.on && a.record && a.record.of >= 10) bar.append('On the ' + a.record.of + ' deer visits you tagged yourself, it gets buck or doe right on ' + a.record.right + '. ');
  if (a.on && !a.eyes) bar.append('The recognition files are missing, so it goes by the camera alone. ');
  const b = el('button', 'editor', a.on ? 'Turn off' : 'Turn on'); b.type = 'button';
  b.onclick = async () => { b.disabled = true; try { await api('POST', '/api/auto', { on: !a.on }); await loadQueue(); } catch (err) { toast(err.message, true); b.disabled = false; } };
  bar.appendChild(b);
  return bar;
}

function render() {
  countEl.innerHTML = '<b>' + D.remaining + '</b> visit' + (D.remaining === 1 ? '' : 's')
    + (sorting ? ' to sort into bucks and does' : ' without a tag');
  countEl.hidden = !D.remaining && !sorting;
  mainEl.textContent = '';
  if (!sorting) mainEl.appendChild(autoBar());
  if (sorting || D.unsorted) {
    const bar = el('div', 'sortbar', sorting
      ? 'Sorting deer you already tagged. Say buck, doe or fawn for each one. '
      : D.unsorted + (D.unsorted === 1 ? ' deer you tagged earlier does' : ' deer you tagged earlier do') + ' not say buck or doe yet. ');
    const go = el('a', null, sorting ? 'Back to new photos' : 'Sort them now');
    go.href = sorting ? '#' : '#sort';
    bar.appendChild(go);
    mainEl.appendChild(bar);
  }

  if (!visit) {
    const done = el('div', 'done');
    done.appendChild(el('h2', null, D.remaining === 0 ? 'All caught up' : 'Nothing to show'));
    done.appendChild(el('p', null, sorting ? 'Every deer you tagged says buck, doe, fawn or not sure.' : D.remaining === 0
      ? 'Nothing needs you. New photos are tagged by themselves after each sync.'
      : 'No visits loaded. Run a sync, then group photos into visits.'));
    mainEl.appendChild(done);
    renderRecentlyReviewed();
    return;
  }

  // ---- the photo -----------------------------------------------------
  const left = el('div');
  const stage = el('div', 'stage');
  const photo = visit.photos[frame];
  const src = photo && (photo.file || photo.url);
  if (src) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = 'Frame ' + (frame + 1) + ' of ' + visit.photos.length;
    // A photo listed but not yet downloaded is a real state and worth saying,
    // rather than showing a broken image icon.
    img.onerror = () => {
      img.remove();
      stage.prepend(el('div', 'missing', photo.downloaded
        ? 'This frame could not be loaded from disk.'
        : 'This frame has not been downloaded yet — run the sync.'));
    };
    stage.appendChild(img);
  } else {
    stage.appendChild(el('div', 'missing', 'No image for this frame.'));
  }

  if (visit.photos.length > 1) {
    const strip = el('div', 'frames');
    visit.photos.forEach((p, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = i === frame ? 'on' : '';
      b.title = 'Frame ' + (i + 1) + ' — ' + when(p.takenAt);
      const t = document.createElement('img');
      t.src = p.file || p.url || '';
      t.alt = '';
      b.appendChild(t);
      b.onclick = () => { frame = i; render(); };
      strip.appendChild(b);
    });
    stage.appendChild(strip);
  }
  // A thumb steps through the frames the way the arrow keys do.
  let x0 = null;
  stage.addEventListener('touchstart', e => { x0 = e.touches.length === 1 && !e.target.closest('.frames') ? e.touches[0].clientX : null; }, { passive: true });
  stage.addEventListener('touchend', e => {
    if (x0 === null) return;
    const moved = e.changedTouches[0].clientX - x0, to = frame + (moved < 0 ? 1 : -1);
    if (Math.abs(moved) > 45 && to >= 0 && to < visit.photos.length) { frame = to; render(); }
  }, { passive: true });
  left.appendChild(stage);
  if (photo && photo.file) {
    const row = el('div', 'under'), b = el('button'), on = STARS.has(photo.id); b.type = 'button';
    b.textContent = on ? '\u2605 Favorite' : '\u2606 Keep as a favorite'; b.setAttribute('aria-pressed', String(on));
    b.onclick = async () => { try { await api('POST', '/api/photos/' + encodeURIComponent(photo.id) + '/star', { on: !on }); on ? STARS.delete(photo.id) : STARS.add(photo.id); render(); } catch (err) { toast(err.message, true); } };
    row.appendChild(b); left.appendChild(row);
  }
  mainEl.appendChild(left);

  // ---- what is in it -------------------------------------------------
  const side = el('div', 'side');

  const head = el('div', 'card');
  head.appendChild(el('h2', null, visit.camera_name));
  head.appendChild(el('div', 'sub', when(visit.started_at)));
  head.appendChild(el('div', 'sub',
    visit.photo_count + ' frame' + (visit.photo_count === 1 ? '' : 's')
    + (visit.spanSeconds ? ' over ' + visit.spanSeconds + 's' : '')
    + ' \\u2014 one visit, tagged once'));
  if (visit.context) {
    const cx = el('div');
    cx.id = 'conditions';
    cx.appendChild(el('div', 'sub', weatherLine(visit.context)));
    cx.appendChild(el('div', 'sub', skyLine(visit.context.sky)));
    const held = windowLine(visit.context);
    if (held) cx.title = held;
    head.appendChild(cx);
  }
  side.appendChild(head);

  const tagCard = el('div', 'card');
  tagCard.appendChild(el('h2', null, 'What was there?'));

  // A person's tags and the camera's own guesses are different facts, and the
  // first real photos proved the screen has to say so: SpyPoint's AI tag
  // rendered exactly like a human tag, so a visit arrived looking already
  // tagged, Enter felt natural, and the guess stayed unconfirmed for ever —
  // invisible to the ranking, which counts only confirmed sightings.
  const human = visit.detections.filter(d => d.source !== 'camera-ai');
  const auto = visit.auto && human.every(d => d.source === 'assist');
  if (auto) tagCard.appendChild(el('div', 'sub auto', 'Tagged by the app. ' + visit.auto + (human.length ? ' Change anything that is wrong, or leave it.' : '')));
  const list = el('ul', 'tags');
  if (!human.length) {
    list.appendChild(el('li', 'empty', auto ? 'No animal.' : 'Nothing tagged yet.'));
  } else {
    for (const d of human) {
      const li = document.createElement('li');
      const what = el('span', 'what');
      what.textContent = (d.count > 1 ? d.count + ' ' : '') + describe(d);
      if (d.buck_name) {
        what.appendChild(document.createTextNode(' \\u2014 '));
        what.appendChild(el('span', 'buck', d.buck_name));
      }
      li.appendChild(what);
      const del = el('button', null, '\\u00d7');
      del.title = 'Remove this tag';
      del.setAttribute('aria-label', 'Remove ' + describe(d));
      del.onclick = () => removeDetection(d.id);
      li.appendChild(del);
      if (d.species === 'deer') li.appendChild(whichDeer(d));
      list.appendChild(li);
    }
  }
  tagCard.appendChild(list);

  // The camera's guesses, kept apart from the tags and never deletable: they
  // are the machine's claim, not yours, and agreeing writes YOUR tag rather
  // than promoting the guess. The claim rows stay behind untouched — they are
  // the record of what the vendor's AI said, right or wrong.
  const sug = suggestions();
  if (sug.mapped.length || sug.unmapped.length) {
    const box = el('div', 'suggest');
    box.appendChild(el('div', 'who', 'The camera thinks'));
    const have = new Set(human.map(d => d.species));
    for (const g of sug.mapped) {
      const said = g.words.filter(w => w !== g.species);
      const saidTxt = said.length
        ? ' (it said \\u201c' + said.join('\\u201d, \\u201c') + '\\u201d)' : '';
      // Already tagged: the claim is settled, so it must stop being a button —
      // a second click would turn one deer into two.
      if (have.has(g.species)) {
        box.appendChild(el('div', 'word', g.species + saidTxt + ' \\u2014 agreed'));
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = (g.sex || g.species) + saidTxt + ' \\u2014 agree?';
      b.onclick = () => tag(g.species, g.sex);
      box.appendChild(b);
    }
    for (const w of sug.unmapped) {
      box.appendChild(el('div', 'word',
        'It says \\u201c' + w + '\\u201d \\u2014 not a species this tool tracks; tag what you see.'));
    }
    if (sug.mapped.length) {
      box.appendChild(el('div', 'note',
        'Y agrees with all of it.'));
    }
    tagCard.appendChild(box);
  }

  // This program's own read, kept apart from the camera's: measured against
  // frames YOU reviewed as empty on this camera, never against some model's
  // idea of what woods look like. Absent until that baseline exists.
  if (visit.wind) {
    const wbox = el('div', 'suggest');
    wbox.appendChild(el('div', 'who', 'Looks like wind'));
    const pct = Math.round((PHASH.HASH_BITS - visit.wind.bits) / PHASH.HASH_BITS * 100);
    wbox.appendChild(el('div', 'word',
      'Every frame is a ' + pct + '% match to the ' + visit.wind.of
      + ' frames you reviewed as empty on this camera.'));
    wbox.appendChild(el('div', 'note', 'N agrees. Your eyes overrule.'));
    tagCard.appendChild(wbox);
  }

  const keys = el('div', 'keys');
  const addBtn = (label, key, fn, cls) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (cls) b.className = cls;
    b.appendChild(document.createTextNode(label));
    b.appendChild(el('kbd', null, key));
    b.onclick = fn;
    keys.appendChild(b);
    return b;
  };
  addBtn('Buck', 'B', () => tag('deer', 'buck'));
  addBtn('Doe', 'E', () => tag('deer', 'doe'));
  addBtn('Fawn', 'F', () => tag('deer', 'fawn'));
  addBtn('Deer, not sure', 'D', () => tag('deer', 'unknown'));
  addBtn('Turkey', 'T', () => tag('turkey'));
  addBtn('Other', 'O', () => tag('other'));
  if (!sorting) addBtn('Nothing here', 'N', nothingHere);
  tagCard.appendChild(el('div', 'sub', 'One press for each animal. Two does is Doe, twice.'));
  addBtn(auto ? 'Looks right, next' : 'Next visit', 'ENTER', () => finish(true), 'wide primary');
  tagCard.appendChild(keys);

  side.appendChild(tagCard);

  const help = el('div', 'card');
  help.appendChild(el('h2', null, 'Why a visit, not a photo'));
  help.appendChild(el('div', 'sub',
    'These cameras fire two frames per trigger, and a deer working through sets '
    + 'off several. Tagging each frame would mean labelling the same animal six '
    + 'times. Arrow keys step through the frames; the tag covers the visit.'));
  side.appendChild(help);

  mainEl.appendChild(side);
  renderRecentlyReviewed();
}

function renderRecentlyReviewed() {
  if (!recentlyReviewed.length) return;
  const card = el('section', 'card history');
  card.appendChild(el('h2', null, 'Recently reviewed'));
  card.appendChild(el('div', 'sub', 'Restore a visit if it was accidentally marked complete. Each restore is recorded.'));
  for (const v of recentlyReviewed) {
    const row = el('div', 'history-row');
    const detail = el('div', 'detail');
    detail.appendChild(el('div', null, v.camera_name || 'Camera'));
    detail.appendChild(el('div', 'sub', when(v.started_at) + ' · reviewed ' + when(v.reviewed_at)));
    row.appendChild(detail);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Restore to queue';
    button.onclick = async () => {
      if (!confirm('Put this visit back into the review queue?')) return;
      button.disabled = true;
      try {
        await api('POST', '/api/visits/' + v.id + '/review', { reviewed: false });
        await loadQueue();
        toast('Visit restored to the review queue');
      } catch (err) { button.disabled = false; toast(err.message, true); }
    };
    row.appendChild(button);
    card.appendChild(row);
  }
  mainEl.appendChild(card);
}

// ---- actions ----------------------------------------------------------

/**
 * The camera's claims on this visit, grouped for the suggestion box.
 *
 * Grouped by the species each claim maps onto, not by the vendor's word: these
 * cameras tag every frame, so a six-frame deer arrives as six claims (and
 * 'buck' and 'deer' both mean deer here) — one button per species is one
 * animal to agree about, which is the visit grain everything else uses. Words
 * that map to nothing are listed verbatim instead of guessed at.
 */
function suggestions() {
  const mapped = new Map();
  const unmapped = [];
  for (const d of (visit ? visit.detections : [])) {
    if (d.source !== 'camera-ai') continue;
    const word = d.species || 'something';
    if (d.suggestion) {
      if (!mapped.has(d.suggestion)) mapped.set(d.suggestion, new Set());
      mapped.get(d.suggestion).add(word);
    } else if (!unmapped.includes(word)) unmapped.push(word);
  }
  return {
    // Its word for the deer counts only when it used one: a visit it called both
    // buck and doe is for you to sort out.
    mapped: Array.from(mapped, ([species, words]) => {
      const said = ['buck', 'doe', 'fawn'].filter(w => species === 'deer' && words.has(w));
      return { species, sex: said.length === 1 ? said[0] : null, words: [...words] };
    }),
    unmapped,
  };
}

/**
 * Y: agree with everything the camera claims that you have not already tagged.
 * Skipping species you tagged keeps the key idempotent — pressing it twice, or
 * after a D, must not turn one deer into two.
 */
async function agreeAll() {
  if (busy || !visit) return;
  const photo = visit.photos[frame];
  if (!photo) return toast('No frame to tag', true);
  const sug = suggestions();
  if (!sug.mapped.length) return toast('The camera made no claim to agree with', true);
  const have = new Set(visit.detections
    .filter(d => d.source !== 'camera-ai').map(d => d.species));
  const want = sug.mapped.filter(g => !have.has(g.species));
  if (!want.length) return toast('Already tagged everything the camera claims');
  busy = true;
  try {
    for (const g of want) {
      await api('POST', '/api/detections', { photoId: photo.id, species: g.species, sex: g.sex, count: 1 });
    }
    visit = await api('GET', '/api/visits/' + visit.id);
    render();
  } catch (err) { toast(err.message, true); } finally { busy = false; }
}

async function tag(species, sex) {
  if (busy || !visit) return;
  const photo = visit.photos[frame];
  if (!photo) return toast('No frame to tag', true);
  busy = true;
  try {
    await api('POST', '/api/detections', { photoId: photo.id, species, sex: sex || null, count: 1 });
    visit = await api('GET', '/api/visits/' + visit.id);
    render();
  } catch (err) {
    toast(err.message, true);
  } finally { busy = false; }
}

async function removeDetection(id) {
  if (busy) return;
  busy = true;
  try {
    await api('DELETE', '/api/detections/' + id);
    visit = await api('GET', '/api/visits/' + visit.id);
    render();
  } catch (err) { toast(err.message, true); } finally { busy = false; }
}

/** "Buck, 8 points", from what the tag says and no more. */
function describe(d) {
  if (d.species !== 'deer') return d.species || 'unidentified';
  const s = d.sex === 'unknown' || !d.sex ? 'Deer' : d.sex.charAt(0).toUpperCase() + d.sex.slice(1);
  return s + (d.sex === 'unknown' ? ', not sure which kind' : '') + (d.points ? ', ' + d.points + ' points' : '');
}

async function setTag(d, patch) {
  if (busy) return;
  busy = true;
  try {
    await api('PATCH', '/api/detections/' + d.id, patch);
    visit = await api('GET', '/api/visits/' + visit.id);
    await rankBucksForVisit(visit);
  } catch (err) { toast(err.message, true); }
  busy = false;
  render();
}

/**
 * One animal's own row: what it is, how many points, and which one it is.
 *
 * Attached to YOUR tag, never to the camera's guess. Points are recorded even
 * when you cannot say which buck it was, because "an eight-pointer" is a fact
 * about this visit on its own.
 */
function whichDeer(d) {
  const box = el('div', 'is');
  for (const [sex, label] of [['buck', 'Buck'], ['doe', 'Doe'], ['fawn', 'Fawn'], ['unknown', 'Not sure']]) {
    const b = el('button', null, label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(d.sex === sex));
    b.onclick = () => { if (d.sex !== sex) setTag(d, { sex }); };
    box.appendChild(b);
  }
  if (d.sex === 'buck') {
    const p = document.createElement('select');
    p.setAttribute('aria-label', 'How many points');
    p.appendChild(new Option('points?', ''));
    for (let n = 1; n <= 24; n++) p.appendChild(new Option(n === 1 ? '1 point' : n + ' points', String(n)));
    p.value = d.points ? String(d.points) : '';
    p.onchange = () => setTag(d, { points: p.value ? Number(p.value) : null });
    box.appendChild(p);
  }
  if (d.sex === 'buck' || d.sex === 'doe') {
    const s = document.createElement('select');
    s.setAttribute('aria-label', 'Which ' + d.sex + ' is it');
    s.appendChild(new Option('which ' + d.sex + '? not sure', ''));
    // Same points first: that is the question you are actually asking.
    const mine = bucks.filter(b => b.sex === d.sex);
    const near = b => (d.points && b.points === d.points ? 0 : 1);
    mine.map((b, i) => [b, i]).sort((x, y) => near(x[0]) - near(y[0]) || x[1] - y[1]).forEach(([b]) => {
      s.appendChild(new Option(b.name + (b.recentVisits ? ' (here ' + b.recentVisits + (b.recentVisits === 1 ? ' time' : ' times') + ' lately)' : ''), String(b.id)));
    });
    s.appendChild(new Option(d.sex === 'doe' ? '+ New doe, name her for me' : d.points ? '+ New ' + d.points + '-point, name him for me' : '+ New buck, name him for me', 'auto'));
    s.appendChild(new Option('+ New, I will type a name', 'type'));
    s.value = d.buck_id ? String(d.buck_id) : '';
    s.onchange = () => {
      if (s.value === 'type') return typeName(d, box, s);
      if (s.value === 'auto') return newDeer(d, { autoName: true });
      setTag(d, { buckId: s.value ? Number(s.value) : null });
    };
    box.appendChild(s);
    const a = el('a', 'cmp', 'Compare photos side by side'); a.href = '/compare#tag=' + d.id; box.appendChild(a);
  }
  return box;
}

async function newDeer(d, how) {
  try {
    const made = await api('POST', '/api/bucks', Object.assign({ sex: d.sex, points: d.points || null }, how));
    await setTag(d, { buckId: made.id });
    toast('Tagged as ' + made.name);
  } catch (err) { toast(err.message, true); render(); }
}

/** Naming happens in the page, not in a prompt(), which a stray Escape dismisses. */
function typeName(d, box, sel) {
  const form = document.createElement('form');
  const input = document.createElement('input');
  input.placeholder = d.sex === 'doe' ? 'Old Nell' : 'Split G2'; input.maxLength = 60;
  input.setAttribute('aria-label', 'Name');
  const ok = el('button', null, 'Save name');
  form.append(input, ok);
  form.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') { form.remove(); sel.value = ''; } };
  form.onsubmit = e => { e.preventDefault(); if (input.value.trim()) newDeer(d, { name: input.value.trim() }); };
  box.appendChild(form);
  input.focus();
}

/**
 * Reviewed, and genuinely empty. This is a claim, not an absence of one —
 * see the note at the top of this file.
 */
async function nothingHere() {
  if (!visit) return;
  await finish(false);
}

async function finish(hadSomething) {
  if (busy || !visit) return;
  if (sorting) {
    // Every deer on it named for what it is: that visit has been looked at.
    const left = visit.detections.some(d => d.species === 'deer' && d.source !== 'camera-ai' && !d.sex);
    if (!left) {
      D.remaining = Math.max(0, D.remaining - 1);
      try { await api('POST', '/api/visits/' + visit.id + '/review', { reviewed: true }); }
      catch (err) { toast(err.message, true); return; }
    }
    queue = queue.filter(v => v.id !== visit.id);
    visit = queue[0] || null; frame = 0;
    if (!visit) return loadQueue();
    await rankBucksForVisit(visit);
    return render();
  }
  busy = true;
  try {
    await api('POST', '/api/visits/' + visit.id + '/review', { reviewed: true, empty: !hadSomething });
    if (visit.auto) D.sorted = Math.max(0, D.sorted - 1); else D.remaining = Math.max(0, D.remaining - 1);
    queue = queue.filter(v => v.id !== visit.id);
    visit = queue[0] || null;
    frame = 0;
    if (!visit && D.remaining + D.sorted > 0) return loadQueue();
    await rankBucksForVisit(visit);
    render();
    toast(hadSomething ? 'Marked reviewed' : 'Marked reviewed \\u2014 nothing there');
  } catch (err) { toast(err.message, true); } finally { busy = false; }
}

// ---- keyboard ---------------------------------------------------------
// The whole point of the screen. A season is thousands of frames and a mouse
// round trip per frame is the difference between an evening and never finishing.
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'd') { e.preventDefault(); tag('deer', 'unknown'); }
  else if (k === 'b') { e.preventDefault(); tag('deer', 'buck'); }
  else if (k === 'e') { e.preventDefault(); tag('deer', 'doe'); }
  else if (k === 'f') { e.preventDefault(); tag('deer', 'fawn'); }
  else if (k === 't') { e.preventDefault(); tag('turkey'); }
  else if (k === 'o') { e.preventDefault(); tag('other'); }
  else if (k === 'y') { e.preventDefault(); agreeAll(); }
  else if (k === 'n' && !sorting) { e.preventDefault(); nothingHere(); }
  else if (e.key === 'Enter') { e.preventDefault(); finish(true); }
  else if (e.key === 'ArrowRight' && visit) {
    e.preventDefault();
    frame = Math.min(visit.photos.length - 1, frame + 1); render();
  } else if (e.key === 'ArrowLeft' && visit) {
    e.preventDefault();
    frame = Math.max(0, frame - 1); render();
  }
});

api('GET', '/api/stars').then(list => { STARS = new Set(list); if (visit && list.length) render(); }).catch(() => {});
loadQueue().catch(err => {
  mainEl.appendChild(el('div', 'done', 'Could not load visits: ' + err.message));
});
</script>
</html>`;
}
