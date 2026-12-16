/**
 * spots-page.mjs — the ideas from spots.mjs, with what is known and what is not.
 */
import { registerSnippet } from './offline.mjs';
import { pageHtml } from './page-shell.mjs';

const SCRIPT = String.raw`
async function load() {
  try { draw(await api('GET', '/api/spots')); } catch (err) { failed('work out new spots', err); }
}

function spot(s, i) {
  const c = el('div', 'spot'), said = el('span', 'note bad');
  said.setAttribute('role', 'alert');
  c.appendChild(el('h3', null, (s.type === 'stand' ? 'Stand idea ' : 'Camera idea ') + (i + 1) + (s.facingName ? ', facing ' + s.facingName : '')));
  const ul = el('ul');
  for (const r of s.reasons) ul.appendChild(el('li', null, cap(r) + '.'));
  if (s.windShare !== null && s.windShare !== undefined) ul.appendChild(el('li', null, 'Facing that way, the wind suits it on ' + pct(s.windShare) + ' of fall days here (' + s.winds.join(', ') + ').'));
  c.appendChild(ul);
  if (s.unknown) c.appendChild(el('p', 'note warn', s.unknown));
  const row = el('div', 'row');
  const see = el('a', 'button', 'Show on map'); see.href = '/#spots=' + encodeURIComponent(s.key);
  const yes = el('button', 'primary', s.type === 'stand' ? 'Add as a stand' : 'Mark on the map'); yes.type = 'button';
  const no = el('button', null, 'No thanks'); no.type = 'button';
  const answer = async (a, body) => {
    yes.disabled = no.disabled = true; said.textContent = '';
    try { await api('POST', '/api/spots', Object.assign({ key: s.key, answer: a }, body)); await load(); }
    catch (err) { said.textContent = 'Not saved: ' + err.message; yes.disabled = no.disabled = false; }
  };
  yes.onclick = () => {
    const form = el('form', 'row'), box = el('input'), ok = el('button', 'primary', 'Save'), stop = el('button', null, 'Cancel');
    box.value = s.type === 'stand' ? 'New stand' : 'Camera spot'; box.maxLength = 60; box.setAttribute('aria-label', 'Name'); stop.type = 'button';
    form.append(box, ok, stop, said);
    form.onsubmit = e => { e.preventDefault(); if (box.value.trim()) answer('used', { name: box.value.trim() }); };
    stop.onclick = () => { form.replaceWith(row); row.appendChild(said); };
    row.replaceWith(form); box.select();
  };
  no.onclick = () => answer('no');
  yes.classList.add('editor'); no.classList.add('editor');
  row.append(see, yes, no, said);
  c.appendChild(row);
  return c;
}

function draw(d) {
  const parts = [];
  const top = card();
  if (d.status === 'waiting') {
    top.append(el('h1', null, 'Still watching'), el('p', null, 'Suggestions start once the cameras have watched for ' + d.need + ' days. So far: ' + plural(d.watched, 'day') + '.'));
    const bar = el('div', 'progress'), i = el('i'); i.style.width = Math.min(100, d.watched / d.need * 100) + '%'; bar.appendChild(i);
    top.append(bar, el('p', 'note', 'A day counts when at least one camera was known to be working. The daily sync keeps that record, so leave the computer on or let it wake for the sync.'),
      el('p', 'note', 'What will decide them: where deer pass your cameras in daylight, the shape of the ground, field edges, sign you have marked, which way the wind blows in fall, and your property lines. Anything near a road or a building is left out.'));
    parts.push(top);
  } else if (d.status === 'no-ground') {
    top.append(el('h1', null, 'Property lines needed'), el('p', null, 'Spots are only suggested on your own ground, and the property lines have not been read yet. The next daily sync tries again.'));
    parts.push(top);
  } else {
    top.append(el('h1', null, 'New spots to look at'), el('p', null, 'Based on ' + plural(d.watched, 'day') + ' of watching. These are places to walk and judge for yourself: the program cannot see the trees, a trail, or how you would get in.'));
    for (const n of d.notes) top.appendChild(el('p', 'note', n));
    parts.push(top);
    for (const [name, list, none] of [['Stands', d.stands, 'No stand ideas right now. A stand needs a camera nearby that is getting deer.'], ['Cameras', d.cameras, 'No camera ideas right now.']]) {
      const c = card(name);
      if (!list.length) c.appendChild(el('p', 'note', none));
      list.forEach((s, i) => c.appendChild(spot(s, i)));
      if (name === 'Cameras' && d.move) c.appendChild(el('p', null, 'If you move one, move ' + d.move.name + ': ' + plural(d.move.visits, 'deer visit') + ' in ' + d.move.hours.toLocaleString() + ' watched hours, the fewest you have.'));
      parts.push(c);
    }
  }
  main.replaceChildren.apply(main, parts);
}
load();
`;

export const spotsHtml = () => pageHtml({ title: 'New spots', here: '/spots', register: registerSnippet(), script: SCRIPT,
  styles: `
  .spot { border-top: 1px solid var(--line); padding: 4px 0 14px; }
  .spot:first-of-type { border-top: 0; }
  .spot h3 { font-size: 16px; }
  .spot ul { margin: 6px 0 10px; padding-left: 20px; }
  .progress { height: 12px; border-radius: 6px; background: var(--bg); border: 1px solid var(--line); overflow: hidden; margin: 10px 0; }
  .progress i { display: block; height: 100%; background: var(--accent); }
` });
