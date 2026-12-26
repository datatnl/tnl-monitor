import test from 'node:test';
import assert from 'node:assert/strict';
import { bannerFiles, differences, gtmVersion, look } from '../src/watch.js';
import { report } from '../src/report.js';
import { toRows } from '../src/store.js';

test('reads the live version from a Tag Manager file', () => {
  assert.equal(gtmVersion('// Copyright\n(function(){\nvar data = {\n"resource": {\n  "version":"31",\n  \n  "macros":[]'), '31');
  assert.equal(gtmVersion('nothing here'), null);
});

test('finds the Osano settings file in a page', () => {
  assert.deepEqual(bannerFiles('<script src="https://cmp.osano.com/AbC/1-2-3/osano.js"></script><link href="//cmp.osano.com/AbC/1-2-3/osano.js">'), ['https://cmp.osano.com/AbC/1-2-3/osano.js']);
});

const client = { id: 'c', name: 'C', sites: [{ id: 's', name: 'S', origin: 'https://s.test', gtm: 'GTM-1', banner: 'osano' }] };
const web = (version, banner) => async (url) => (url.includes('gtm.js') ? `"resource": {"version":"${version}"` : url.includes('osano.js') ? banner : '<script src="https://cmp.osano.com/a/b/osano.js">');

test('first reading is not a change, a different one is', async () => {
  const first = differences((await look(client, web('1', 'x'))).items, {});
  assert.equal(first.length, 2); assert.ok(first.every((r) => !r.changed));
  const last = Object.fromEntries(first.map((r) => [`${r.site}|${r.item}`, r.value]));
  assert.ok(differences((await look(client, web('1', 'x'))).items, last).every((r) => !r.changed));
  assert.deepEqual(differences((await look(client, web('2', 'x'))).items, last).filter((r) => r.changed).map((r) => r.item), ['Tag Manager version']);
  assert.deepEqual(differences((await look(client, web('1', 'y'))).items, last).filter((r) => r.changed).map((r) => r.item), ['banner settings']);
});

test('a site that cannot be read is an error, not a change', async () => {
  const r = await look(client, async () => { throw new Error('down'); });
  assert.equal(r.items.length, 0); assert.equal(r.errors.length, 2);
});

test('an empty run still produces a report and rows', () => {
  const run = { runId: '1', client: 'c', startedAt: '2026-12-26T00:00:00Z', finishedAt: '2026-12-26T00:01:00Z', status: 'ok', visits: [], findings: [], inventory: [], contents: {}, hosts: {} };
  assert.match(report(run, client), /No findings/);
  assert.equal(toRows(run).runs.length, 1);
});
