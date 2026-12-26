// Proves the check works: it must find every planted fault and report nothing on the clean site.
// Runs before every deployment and at the start of every scheduled check.
import { fileURLToPath } from 'node:url';
import { check } from '../src/run.js';
import { PROFILES } from '../src/browsers.js';
import { dummyClient, fixtures, PLANTED } from './dummy-site.js';

export async function selftest(browsers) {
  const run = await check(dummyClient, { browsers, fixtures, concurrency: 3 });
  const keys = run.findings.map((f) => f.key);
  const missed = PLANTED.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !PLANTED.includes(k));
  const failed = run.visits.filter((v) => !v.ok || (v.site !== 'broken' && (!v.banner || (v.pressed && !v.pressed.ok))));
  const partial = run.findings.filter((f) => PLANTED.includes(f.key) && f.browsers.length < browsers.length).map((f) => `${f.key} only in ${f.browsers}`);
  return { ok: !missed.length && !extra.length && !failed.length && !partial.length, missed, extra, partial, failed: failed.map((v) => `${v.browser} ${v.site} ${v.page} ${v.action}: ${v.error || v.pressed?.why || 'no banner'}`), visits: run.visits.length, run };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const browsers = (process.env.BROWSERS || Object.keys(PROFILES).join(',')).split(',');
  const r = await selftest(browsers);
  console.log(`Self-test in ${browsers.join(', ')}: ${r.visits} visits, ${PLANTED.length - r.missed.length} of ${PLANTED.length} planted faults found, ${r.extra.length} false alarms.`);
  for (const [k, list] of Object.entries({ missed: r.missed, 'false alarm': r.extra, 'not in every browser': r.partial, 'visit problem': r.failed })) list.forEach((x) => console.log(`  ${k}: ${x}`));
  process.exit(r.ok ? 0 : 1);
}
