/**
 * stand-types.mjs — what each kind of stand does about wind, scent, rain and
 * being seen, and how well each of those is known.
 *
 * Looked up 2026-12-15; sources in docs/deer-evidence.md section 11. Wind chill is
 * physics with a published formula, so it moves a suggestion. Scent is not: no
 * independent measurement of any blind turned up, only makers' claims and one
 * man's day with a wind checker. So the claims are shown, named as claims, and a
 * closed blind never turns a wrong wind into a right one.
 */

/** How well a line is known. The page prints these words. */
const MEASURED = 'measured', ONE_TEST = 'one small test', MAKER = 'a blind maker says so',
  HUNTERS = 'hunters\' experience', PLAIN = 'how it is built', UNKNOWN = 'not measured';

const UP_HIGH = { about: 'Scent', say: 'Nothing holds it in. From 25 feet up it passed over a deer 15 to 20 yards away, then came down farther out.', basis: ONE_TEST };
const IN_WIND = { about: 'Wind and cold', say: 'You sit in all of it, so wind chill counts in full.', basis: MEASURED };
const GETS_WET = { about: 'Rain and snow', say: 'No cover.', basis: PLAIN };
const HARNESS = { about: 'Safety', say: 'Wear a full-body harness. One in four bowhunters has fallen, or nearly has.', basis: 'Wisconsin DNR' };

export const STAND_KINDS = {
  stand: { label: 'Tree stand', shelter: 'wide open', open: true, facts: [IN_WIND, UP_HIGH, GETS_WET,
    { about: 'Being seen', say: 'Above a deer\'s eye line, but nothing hides you moving.', basis: HUNTERS },
    { about: 'View', say: 'All around.', basis: PLAIN }, HARNESS] },
  saddle: { label: 'Saddle', shelter: 'wide open', open: true, facts: [IN_WIND, UP_HIGH, GETS_WET,
    { about: 'Being seen', say: 'You can keep the trunk between you and the deer.', basis: HUNTERS },
    { about: 'View', say: 'All around, moving about the tree.', basis: PLAIN }, HARNESS] },
  tripod: { label: 'Tripod', shelter: 'wide open', open: true, facts: [IN_WIND,
    { about: 'Scent', say: 'Nothing holds it in, and most tripods are lower than a tree stand, so it reaches the ground sooner.', basis: HUNTERS }, GETS_WET,
    { about: 'Being seen', say: 'No trunk behind you to break up your outline.', basis: HUNTERS },
    { about: 'View', say: 'All around.', basis: PLAIN }, HARNESS] },
  'ground-blind': { label: 'Ground blind', shelter: 'partly closed', open: false, facts: [
    { about: 'Wind and cold', say: 'Walls stop most of the wind, so it feels close to the air temperature. Open windows let some in.', basis: PLAIN },
    { about: 'Scent', say: 'Starts at a deer\'s nose height. Walls slow it and open windows let it out; how much is unknown.', basis: UNKNOWN },
    { about: 'Rain and snow', say: 'The roof keeps most of it off.', basis: PLAIN },
    { about: 'Being seen', say: 'Hides you moving, but deer notice a new one. Set it up a few weeks ahead, or where they see it from 100 yards.', basis: HUNTERS },
    { about: 'View', say: 'Only through the windows.', basis: PLAIN }] },
  'box-blind': { label: 'Box blind', shelter: 'fully enclosed', open: false, facts: [
    { about: 'Wind and cold', say: 'Out of the wind with the windows shut, so it feels like the air temperature.', basis: PLAIN },
    { about: 'Scent', say: 'Shut windows are said to hold in much of it, and open ones do not. Open only the side you shoot from.', basis: MAKER },
    { about: 'Rain and snow', say: 'Dry.', basis: PLAIN },
    { about: 'Being seen', say: 'Hides you moving. Deer get used to one that stays put.', basis: HUNTERS },
    { about: 'View', say: 'Only through the windows.', basis: PLAIN }] },
  other: { label: 'Other', shelter: null, open: null, facts: [] },
};

export const kindOf = type => STAND_KINDS[type] ?? STAND_KINDS.other;

/** The Weather Service's wind chill, °F and mph. Outside its limits it is the air. */
export function windChillF(tempF, mph) {
  if (!Number.isFinite(tempF)) return null;
  if (!(tempF <= 50) || !(mph > 3)) return tempF;
  const v = mph ** 0.16;
  return 35.74 + 0.6215 * tempF - 35.75 * v + 0.4275 * tempF * v;
}

const mean = list => { const v = list.filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

/**
 * How cold these hours feel in this kind of stand. In a tree this is the worst of
 * it: the forecast is for open ground, and timber takes some of that wind off.
 */
export function feelsLikeF(type, hours) {
  const { open } = kindOf(type);
  if (open === null) return null;
  return mean(hours.map(h => (open ? windChillF(h.temp, h.wind) : h.temp ?? null)));
}

/** The Weather Service's "exposed skin can freeze in 30 minutes". */
export const FROSTBITE_F = -19;
export const BITTER_F = 0;
/** Inches an hour: a steady rain, or about a third of an inch of snow. */
export const WET_IN_PER_HOUR = 0.03;
export const TREE_WIND_MPH = 22;

/**
 * What the weather does to the person in this stand, in points. About staying put,
 * never about deer. A blind escapes all of it, which is the difference a blind makes.
 */
export function exposure(type, hours) {
  if (!kindOf(type).open || !hours.length) return [];
  const out = [];
  const feels = feelsLikeF(type, hours), wind = mean(hours.map(h => h.wind)), wet = mean(hours.map(h => h.precip));
  const named = `it feels like ${Math.round(feels)}°F in an open stand`;
  if (feels !== null && feels <= FROSTBITE_F) out.push({ key: 'frostbite', points: -10, why: `${named}, cold enough to freeze bare skin in 30 minutes` });
  else if (feels !== null && feels <= BITTER_F) out.push({ key: 'cold', points: -4, why: named });
  if (wet !== null && wet >= WET_IN_PER_HOUR) out.push({ key: 'wet', points: -3, why: 'this stand has no roof and it will be wet' });
  if (wind !== null && wind > TREE_WIND_MPH) out.push({ key: 'sway', points: -4, why: `wind over ${TREE_WIND_MPH} mph is a lot to sit in up high` });
  return out;
}

/** What to say about a closed blind on a wrong wind. Null for an open stand. */
export const closedNote = type => ({
  'box-blind': 'shut windows may hold some of it, but nobody has measured that',
  'ground-blind': 'the walls are not known to hold it in',
}[type] ?? null);
