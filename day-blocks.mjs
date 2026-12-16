/**
 * day-blocks.mjs — one day in blocks of about three hours, and for every stand:
 * sit, maybe, or skip.
 *
 * The answers are rules rather than a new score, so each one can be said in a
 * sentence. In the order they are asked:
 *
 *   1. Is the wind right for this stand for most of the block? If not, skip.
 *   2. Do deer walk much at that time of day? Dawn and dusk yes; the middle of
 *      the day about half as much (Deer-Forest time budget, docs/deer-evidence.md
 *      section 5), except around the rut.
 *   3. Does rain, a turning wind, poor sight or a worn-out stand take it down?
 *   4. Can you sit there? An open stand in bitter cold, rain or a gale is a maybe
 *      where a blind is not (stand-types.mjs).
 *
 * General deer behaviour, not a pattern learned from these cameras.
 */

import { shootingHours } from './legal-light.mjs';
import { seasonalNormalF } from './movement-model.mjs';
import { shotFactors } from './hunt-season.mjs';
import { exposure, feelsLikeF, closedNote } from './stand-types.mjs';

const CUTS = [9, 12, 15, 18].map(h => h * 60);
/** A piece shorter than this joins its neighbour. */
const SHORTEST = 75;
const minutes = naive => Number(naive.slice(11, 13)) * 60 + Number(naive.slice(14, 16));

export function clock(min) {
  if (min === 720) return 'noon';
  const h = Math.floor(min / 60), m = min % 60;
  return (h % 12 || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' AM' : ' PM');
}

/** Legal light, cut at 9, noon, 3 and 6. */
export function blocksFor(day) {
  const light = shootingHours(day.sunrise, day.sunset, { utcOffsetSeconds: day.utcOffsetSeconds });
  if (!light) return [];
  const open = minutes(day.sunrise) - light.rules.beforeSunriseMin;
  const close = minutes(day.sunset) + light.rules.afterSunsetMin;
  const edges = [open, ...CUTS.filter(c => c - open >= SHORTEST && close - c >= SHORTEST), close];
  return edges.slice(1).map((to, i) => {
    const from = edges[i], first = i === 0, last = i === edges.length - 2;
    return {
      from, to, first, last,
      name: first ? 'Morning' : last ? 'Evening' : from < 12 * 60 ? 'Late morning' : from < 15 * 60 ? 'Midday' : 'Afternoon',
      label: (first ? 'First light' : clock(from)) + ' to ' + (last ? 'dark' : clock(to)),
      endsAt: light.open + (to - open) * 60000,
      hours: day.hourly.filter(h => { const t = minutes(h.time); return t + 60 > from && t < to; }),
    };
  });
}

/** One block as a sit the stand ranking can score. */
export function blockSit(day, block, weapon) {
  const mid = block.hours[Math.floor(block.hours.length / 2)];
  return { date: day.date, window: block.first ? 'AM' : block.last ? 'PM' : 'MID', weapon,
    windDir: mid?.windDir ?? null, hourly: block.hours };
}

/** The light a block falls in, in bucks.mjs words. */
const bandOf = block => (block.first ? 'dawn' : block.last ? 'dusk' : 'day');

const LEVELS = ['skip', 'maybe', 'sit'];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** How much deer are likely to be moving in this block: 0, 1 or 2, and why. */
function movement(day, block) {
  const phase = day.rut ?? '';
  const late = /Late season|recovery/.test(phase);
  if (block.first && late) {
    const mean = block.hours.reduce((s, h) => s + h.temp, 0) / block.hours.length;
    const warm = mean >= seasonalNormalF(new Date(day.date + 'T12:00:00')) + 8;
    return warm ? { level: 2, why: 'a warm spell, which moves deer into the morning' }
      : { level: 1, why: 'food decides it this late, and deer feed more in the afternoon' };
  }
  if (block.first || block.last) return { level: 2, why: 'deer walk most around first and last light' };
  if (/^Peak rut — (seeking|best week)/.test(phase)) return { level: 2, why: 'the peak of the rut, when bucks travel all day' };
  if (/rut|Post-peak/i.test(phase) && !/Second|Pre-rut/.test(phase)) return { level: 1, why: 'the rut keeps some bucks moving through the day' };
  return { level: 0, why: 'deer walk about half as much in the middle of the day' };
}

/** Sit, maybe or skip, for one stand in one block. `row` is from rankStands. */
export function judge(row, day, block, weapon) {
  const move = movement(day, block);
  if (row.huntable === null) return { verdict: 'unknown', why: row.windFrom ? 'no facing arrow, so the wind cannot be judged' : 'no wind forecast' };
  if (row.huntable === false || (row.windShare !== null && row.windShare < 0.5)) {
    const shut = closedNote(row.type);
    return { verdict: 'skip', why: `${row.windFrom} wind carries your scent to the deer${shut ? ', and ' + shut : ''}` };
  }
  if (move.level === 0) return { verdict: 'skip', why: move.why };
  // Each of these takes it down to a maybe; two of the heavy ones end it.
  const against = [];
  const rain = block.hours.reduce((s, h) => s + (h.precip ?? 0), 0);
  if (rain >= 0.08 * block.hours.length) against.push('heavy rain or snow');
  for (const f of shotFactors(block.hours, weapon)) against.push(f.key === 'sight' ? 'too little to see for a rifle' : 'too windy for a long shot');
  const worst = against.length;
  const felt = exposure(row.type, block.hours);
  if (felt.some(f => f.key === 'frostbite')) return { verdict: 'skip', why: felt.find(f => f.key === 'frostbite').why };
  against.push(...felt.filter(f => f.key !== 'wet' || rain < 0.08 * block.hours.length).map(f => f.why));
  const bad = row.windHours.find(h => h.ok === false);
  if (bad) against.push(`the wind is wrong around ${clock(minutes(bad.time))}`);
  if (row.sideWind) against.push('a crosswind, so only part of the ground stays clean of your scent');
  if (row.pressure?.points <= -8) against.push('this stand has been hunted hard lately');
  const level = worst > 1 ? 0 : Math.min(move.level, against.length ? 1 : 2);
  return { verdict: LEVELS[level], why: against.length ? against.join(', and ') : move.why };
}

/** "Sit first light to 9 AM. Skip 9 AM to 3 PM: …" — neighbours that agree are joined. */
export function sentence(cells, blocks) {
  if (cells.every(c => c.verdict === 'unknown')) return cap(cells[0].why) + '.';
  const runs = [];
  cells.forEach((c, i) => {
    const last = runs.at(-1);
    if (last && last.verdict === c.verdict && last.why === c.why) last.b = i;
    else runs.push({ ...c, a: i, b: i });
  });
  return runs.map(r => {
    const a = blocks[r.a], b = blocks[r.b];
    const when = (a.first ? 'first light' : clock(a.from)) + ' to ' + (b.last ? 'dark' : clock(b.to));
    const word = r.verdict === 'unknown' ? 'Cannot say for' : cap(r.verdict);
    return `${word} ${a.first && b.last ? 'all day' : when}${r.verdict === 'sit' ? '' : ': ' + r.why}.`;
  }).join(' ');
}

/**
 * Every stand against every block. `rank(sits)` is rankSits, handed in so this
 * file needs no database.
 */
export function dayPlan(day, { rank, weapon, now = Date.now() }) {
  if (!day || /Off season/.test(day.rut ?? '')) return null;
  const blocks = blocksFor(day).filter(b => b.hours.length);
  if (!blocks.length) return null;
  const ranked = rank(blocks.map(b => blockSit(day, b, weapon)));
  const byId = new Map();
  ranked.forEach(({ stands }, i) => {
    for (const row of stands) {
      const s = byId.get(row.id) ?? { id: row.id, name: row.name, type: row.type, typeLabel: row.typeLabel, shelter: row.shelter, cells: [] };
      const feels = feelsLikeF(row.type, blocks[i].hours);
      s.cells[i] = { ...judge(row, day, blocks[i], weapon), windFrom: row.windFrom, total: row.total, feels: feels === null ? null : Math.round(feels) };
      byId.set(row.id, s);
    }
  });
  const stands = [...byId.values()].map(s => ({ ...s, line: sentence(s.cells, blocks) }));
  const worth = s => s.cells.reduce((n, c) => n + Math.max(0, LEVELS.indexOf(c.verdict)), 0);
  stands.sort((a, b) => worth(b) - worth(a) || a.name.localeCompare(b.name));
  return {
    blocks: blocks.map((b, i) => {
      // The strongest verdict first, then the ranking's own points.
      const best = stands.filter(s => ['sit', 'maybe'].includes(s.cells[i].verdict))
        .sort((x, y) => LEVELS.indexOf(y.cells[i].verdict) - LEVELS.indexOf(x.cells[i].verdict) || y.cells[i].total - x.cells[i].total)[0];
      return { name: b.name, label: b.label, band: bandOf(b), over: b.endsAt <= now,
        best: best ? { id: best.id, name: best.name, verdict: best.cells[i].verdict } : null };
    }),
    stands,
  };
}
