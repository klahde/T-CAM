/**
 * food-page.mjs — what there is to eat, from food.mjs, in the order it is useful.
 */
import { registerSnippet } from './offline.mjs';
import { pageHtml } from './page-shell.mjs';

const SCRIPT = String.raw`
const acres = n => (n < 0.5 ? 'none' : n + (n === 1 ? ' acre' : ' acres'));
const share = x => (x === null ? '?' : x < 0.01 ? 'under 1%' : Math.round(x * 100) + '%');
const dot = c => { const i = el('i', 'dot'); i.style.background = 'rgb(' + c.join(',') + ')'; return i; };

function draw(d) {
  if (d.status !== 'ready') {
    const c = card();
    c.append(el('h1', null, 'Not read yet'), el('p', null, d.status === 'no-ground' ? 'This needs your property lines first. The next daily sync tries to read them.' : 'The next daily sync looks up what grows on your ground.'));
    main.replaceChildren(c); return;
  }
  const now = card(), byKey = Object.fromEntries(d.land.map(k => [k.key, k]));
  now.append(el('h1', null, d.season.name + ' food'), el('p', null, d.season.says));
  const have = d.season.foods.map(k => byKey[k]).filter(Boolean);
  if (have.length) {
    now.appendChild(el('h3', null, 'Where it is'));
    const ul = el('ul', 'plain');
    for (const k of have) { const li = el('li'); li.append(dot(k.color), k.label + ': ' + acres(k.mine) + ' on your ground, ' + acres(k.around) + ' within half a mile'); ul.appendChild(li); }
    now.appendChild(ul);
  }
  const trees = d.trees.filter(t => d.season.trees.includes(t.food)).map(t => t.name.toLowerCase());
  if (trees.length) now.appendChild(el('p', null, 'Trees worth finding now: ' + and(trees) + '.'));
  const see = el('a', 'button', 'Show on the map'); see.href = '/#food'; now.appendChild(see);

  const parts = [now];
  if (d.stands.length) {
    const c = card('Food near your stands');
    for (const s of d.stands) {
      c.appendChild(el('h3', null, s.name));
      c.appendChild(el('p', null, s.foods.length ? s.foods.slice(0, 5).map(f => f.label + (f.yards ? ', ' + f.yards + ' yards ' + f.toward : ', right there')).join('. ') + '.' : 'Nothing mapped within a quarter mile.'));
    }
    c.appendChild(el('p', 'note', 'To the nearest edge of a patch of half an acre or more.'));
    parts.push(c);
  }

  const land = card('What grows here');
  land.appendChild(el('p', 'note', 'Your ground is about ' + d.acres + ' acres. "Around" is the half mile past your lines.'));
  land.appendChild(table(['', 'Yours', 'Around'], d.land.map(k => [k.label, k.mine < 0.5 ? '\u2013' : k.mine + ' ac', k.around < 0.5 ? '\u2013' : k.around + ' ac'])));
  land.querySelectorAll('tr td:first-child').forEach((td, i) => td.prepend(dot(d.land[i].color)));
  land.appendChild(el('p', 'note', 'From USDA satellite maps of the ' + d.year + ' season' + (d.fields ? ', with the fields you outlined shown as you marked them' : '') + '. Corn and beans often trade places from one year to the next. Hay, alfalfa and pasture are easy to mix up from space.'));
  parts.push(land);

  if (d.trees.length) {
    const c = card('Trees in the woods');
    c.appendChild(table(['', 'Yours', 'Around'], d.trees.map(t => [t.name, share(t.mine), share(t.around)])));
    const gives = new Map(); for (const t of d.trees) if (t.gives) gives.set(t.gives, (gives.get(t.gives) || []).concat(t.name.toLowerCase()));
    const ul = el('ul', 'plain'); for (const [g, n] of gives) { const li = el('li'); li.append(el('b', null, cap(and(n))), ': ' + g.charAt(0).toLowerCase() + g.slice(1) + '.'); ul.appendChild(li); }
    c.append(el('h3', null, 'What deer get from them'), ul,
      el('p', 'note', 'Each tree\'s share of the wood standing, from a Forest Service map made from satellite pictures and measured plots around 2018. It is good for the mix in a woods, not for finding one tree.'));
    parts.push(c);
  }
  const miss = card('What no map can show');
  miss.append(el('p', null, 'Which oaks dropped acorns this year, an old apple tree, berry brush under the trees, or whether a crop is still standing. When you find one, mark it on the map with Tools, Scouting, Mark sign.'),
    el('p', 'note', 'This is for scouting. It does not change how your sits or stands are rated.'));
  parts.push(miss);
  main.replaceChildren.apply(main, parts);
}
api('GET', '/api/food').then(draw, err => failed('load this', err));
`;

export const foodHtml = () => pageHtml({ title: 'Deer food', here: '/food', register: registerSnippet(), script: SCRIPT,
  styles: `
  .dot { display: inline-block; width: 13px; height: 13px; border-radius: 3px; margin-right: 8px; vertical-align: -1px; border: 1px solid rgba(0,0,0,.35); }
  td:first-child { white-space: normal; }
  main .button { margin-top: 8px; }
` });
