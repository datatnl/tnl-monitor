// node src/index.js check --client icc [--browsers chrome,safari] [--sites cutaway] [--reason text]
// node src/index.js watch --client icc     looks for changes, and runs a full check if it finds one
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { check } from './run.js';
import { PROFILES } from './browsers.js';
import { report } from './report.js';
import { openStore, saveScreenshots, toRows } from './store.js';
import { differences, look } from './watch.js';
import { selftest } from '../test/selftest.js';

const { positionals: [mode = 'check'], values: o } = parseArgs({ allowPositionals: true, options: { client: { type: 'string', default: process.env.CLIENT || 'icc' }, browsers: { type: 'string' }, sites: { type: 'string' }, reason: { type: 'string' }, 'skip-selftest': { type: 'boolean' } } });
const client = JSON.parse(fs.readFileSync(new URL(`../config/${o.client}.json`, import.meta.url), 'utf8'));
const browsers = (o.browsers || process.env.BROWSERS || Object.keys(PROFILES).join(',')).split(',');
const version = process.env.VERSION || 'local';
const store = await openStore();

async function fullCheck(reason) {
  const runId = `${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}-${randomUUID().slice(0, 6)}`;
  const base = { runId, client: client.id, reason, version, startedAt: new Date().toISOString(), visits: [], findings: [], inventory: [], contents: {}, hosts: {} };
  const fail = async (status, error) => {
    await store.append('runs', toRows({ ...base, status, error, finishedAt: new Date().toISOString() }).runs);
    console.error(`CHECK FAILED (${status}): ${error}`);
    process.exitCode = 1;
  };
  try {
    if (!o['skip-selftest']) {
      const t = await selftest(browsers);
      if (!t.ok) return fail('self-test failed', JSON.stringify({ missed: t.missed, falseAlarms: t.extra, partial: t.partial, visits: t.failed }).slice(0, 2000));
      console.log(`Self-test passed in ${browsers.join(', ')}.`);
    }
    const last = await store.lastRun(client.id);
    const run = { ...base, ...(await check(client, { browsers, sites: o.sites?.split(','), last, concurrency: Number(process.env.CONCURRENCY || 3), screenshots: true, log: console.log })) };
    const okVisits = run.visits.filter((v) => v.ok).length;
    // If most visits failed the result can't be trusted, so it is saved but never used as "last time".
    // The same goes for a check of only some sites or browsers, which would make the rest look fixed.
    run.status = okVisits < run.visits.length * 0.7 ? 'too many failed visits' : o.sites || o.browsers ? 'partial' : 'ok';
    const rows = toRows(run);
    await store.append('visits', rows.visits);
    await store.append('findings', rows.findings);
    await saveScreenshots(run, process.env.EVIDENCE_BUCKET);
    await store.append('runs', rows.runs); // last, so a run only counts once everything else is saved
    console.log(`\n${report(run, client)}\nSaved to ${store.where} as run ${runId}.`);
    if (run.status === 'too many failed visits') { console.error(`CHECK FAILED: only ${okVisits} of ${run.visits.length} visits finished.`); process.exitCode = 1; }
  } catch (e) {
    await fail('error', String(e.stack || e).slice(0, 2000));
  }
}

if (mode === 'check') {
  await fullCheck(o.reason || 'scheduled');
} else if (mode === 'watch') {
  const { items, errors } = await look(client);
  const rows = differences(items, await store.lastWatch(client.id));
  const earlier = await store.changesToday(client.id);
  const at = new Date().toISOString();
  // Only the first reading and changes are saved, so the table stays a list of what changed and when.
  await store.append('watch', rows.filter((r) => r.changed || r.previous === null).map((r) => ({ checked_at: at, client: client.id, site: r.site, item: r.item, value: r.value, previous: r.previous, changed: r.changed })));
  const changed = rows.filter((r) => r.changed);
  console.log(changed.length ? changed.map((c) => `CHANGED ${c.site} ${c.item}: ${c.previous} to ${c.value}`).join('\n') : `No changes in ${rows.length} items.`);
  if (errors.length) { console.error(`WATCH PROBLEM: ${errors.join('; ')}`); process.exitCode = 1; }
  // A file that keeps changing by itself must not start a full check every hour.
  if (changed.length && earlier >= 6) { console.error(`WATCH PROBLEM: ${earlier} changes in the last day, so no full check was started.`); process.exitCode = 1; }
  else if (changed.length) await fullCheck(`change: ${changed.map((c) => `${c.site} ${c.item}`).join(', ')}`);
} else {
  console.error(`Unknown command "${mode}". Use check or watch.`); process.exitCode = 1;
}
