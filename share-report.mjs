/**
 * share-report.mjs — a report you can send to someone.
 *
 * One plain page with nothing in it to run and nothing to load. It is built from
 * a short list of what may go in, not by removing things from the page you see,
 * so a figure added to Reports later stays home until someone adds it here.
 *
 * Never in it, whatever is asked for: where a camera or stand is, photos, notes,
 * sits, the weather (which narrows down a place), or anything still untagged.
 * The names of cameras and deer are yours to add, and are off until you do.
 */

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
const clock = h => (h % 12 || 12) + (h % 24 < 12 ? ' AM' : ' PM');
const table = (head, rows) => `<table><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
const rate = x => (x.rate === null ? 'too few hours' : x.rate.toFixed(1));

export function shareReport(r, { cameras = false, deer = false } = {}) {
  const title = r.range === 'season' ? `${r.from.slice(0, 4)} deer season` : `Deer, ${day(r.from)} to ${day(r.to)}`;
  const parts = [`<h1>${esc(title)}</h1>`,
    table(['Deer visits', 'Bucks', 'Does', 'Fawns', 'Camera days watched'], [[r.deer, r.buck, r.doe, r.fawn, r.watched]]),
    '<p>A visit is one stop in front of a camera, however many photos it took.</p>'];
  if (r.cameras.length) {
    // Numbered by name, not by rank, so two copies of one week agree.
    const number = new Map(r.cameras.map(c => c.name).sort().map((n, i) => [n, `Camera ${i + 1}`]));
    parts.push('<h2>Cameras</h2>', table(['Camera', 'Deer visits', 'Per 100 hours watched'], r.cameras.map(c => [cameras ? c.name : number.get(c.name), c.visits, rate(c)])));
  }
  if (r.seasons) {
    parts.push('<h2>Bow and rifle</h2>', table(['Season', 'Deer visits', 'Per 100 hours watched'],
      [['Bow', r.seasons.bow.visits, rate(r.seasons.bow)], ['Rifle week', r.seasons.rifle.visits, rate(r.seasons.rifle)]]));
  }
  if (r.deer) {
    const rows = [];
    for (let i = 0; i < 24; i += 4) rows.push([`${clock(i)} to ${clock(i + 4)}`, r.hours.slice(i, i + 4).reduce((a, b) => a + b, 0)]);
    parts.push('<h2>Time of day</h2>', table(['By the sun', 'Deer visits'], rows));
  }
  if (deer && r.named.length) parts.push('<h2>Deer we know</h2>', table(['Deer', 'Visits'], r.named.map(b => [b.name, b.visits])));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:0 auto;padding:20px;color:#1a1c19;background:#fff}h1{font-size:24px;line-height:1.2}h2{font-size:18px;margin:26px 0 8px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:7px 10px 7px 0;border-top:1px solid #dcdfd8;font-weight:400}th{color:#5d6159;font-size:14px;border-top:0}p{color:#5d6159;font-size:14px}</style>
</head><body>
${parts.join('\n')}
</body></html>
`;
}

export const shareName = r => `deer-${r.range === 'season' ? r.from.slice(0, 4) + '-season' : r.from + '-to-' + r.to}.html`;
