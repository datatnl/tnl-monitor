import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, compare, contents, inventory, known, outsideHosts } from '../src/assess.js';

const client = { id: 't', defaultConsent: 'denied', sites: [{ id: 's', origin: 'https://s.test', pages: ['/'], expectAfterAccept: ['Meta'] }] };
const hit = (provider, phase, more = {}) => ({ phase, at: 100, host: 'x.test', path: '/c', provider, need: provider === 'GA4' ? 'analytics' : 'advertising', type: 'hit', consent: null, events: [{ name: 'page_view', id: 'G-1', params: {} }], ...more });
const v = (action, requests = [], more = {}) => ({ site: 's', page: '/', browser: 'chrome', action, ok: true, banner: 'osano', pressed: action === 'ignore' ? null : { ok: true }, requests, cookies: {}, taggedLinks: [], ...more });
const kinds = (x) => x.map((f) => f.kind);
const denied = { consent: { analytics: false, advertising: false } };

test('a no-cookie signal is not a fault, before a choice or after a rejection', () => {
  assert.deepEqual(kinds(assess([v('ignore', [hit('GA4', 'before', denied)]), v('reject', [hit('GA4', 'after', denied), hit('GA4', 'next', denied)])], client)), []);
});

test('nothing is called "after reject" when the reject button failed', () => {
  const f = kinds(assess([v('reject', [hit('Meta', 'after')], { pressed: { ok: false, why: 'x' } })], client));
  assert.deepEqual(f, ['banner_button_failed']);
});

test('a missing banner and a failed visit are both reported', () => {
  assert.deepEqual(kinds(assess([v('ignore', [], { banner: null })], client)), ['banner_missing']);
  assert.deepEqual(kinds(assess([v('ignore', [], { ok: false, error: 'timeout' })], client)), ['visits_failed']);
});

test('clients whose consent starts as granted are not faulted before a choice, only after a rejection', () => {
  const granted = { ...client, defaultConsent: 'granted' };
  assert.deepEqual(kinds(assess([v('ignore', [hit('Meta', 'before')])], granted)), []);
  assert.deepEqual(kinds(assess([v('reject', [hit('Meta', 'before'), hit('Meta', 'next')])], granted)), ['sent_after_reject']);
});

test('a tag missing in one browser is reported for that browser only', () => {
  const f = assess([v('accept', [hit('Meta', 'after')]), v('accept', [], { browser: 'safari' })], client);
  assert.deepEqual(f.map((x) => [x.kind, x.item]), [['missing_in_browser', 'safari']]);
});

test('one sighting is not confirmed, two are', () => {
  const one = assess([v('ignore', [hit('Meta', 'before')])], client)[0];
  const two = assess([v('ignore', [hit('Meta', 'before')]), v('reject', [hit('Meta', 'before')])], client)[0];
  assert.equal(one.confirmed, false); assert.equal(two.confirmed, true);
});

const meta = (visits) => ({ contents: contents(visits), hosts: outsideHosts(visits, client), visits, at: '2026-12-26T00:00:00Z' });

test('compares with the last run: new, continuing and fixed', () => {
  const bad = [v('ignore', [hit('Meta', 'before')]), v('accept', [hit('Meta', 'after')])];
  const good = [v('ignore'), v('accept', [hit('Meta', 'after')])];
  const first = { findings: compare(assess(bad, client), null, meta(bad)), ...meta(bad) };
  assert.equal(first.findings[0].status, 'first run');
  assert.equal(compare(assess(bad, client), first, meta(bad))[0].status, 'continuing');
  assert.equal(compare(assess(good, client), first, meta(good))[0].status, 'fixed');
});

test('a fault is not called fixed when the site could not be opened', () => {
  const bad = [v('ignore', [hit('Meta', 'before')])];
  const down = [v('ignore', [], { ok: false, error: 'timeout' })];
  const first = { findings: compare(assess(bad, client), null, meta(bad)), ...meta(bad) };
  assert.ok(!compare(assess(down, client), first, meta(down)).some((f) => f.status === 'fixed'));
});

test('notices a value or an event that has disappeared', () => {
  const withValue = [v('accept', [hit('Meta', 'after', { events: [{ name: 'Lead', id: '1', params: { 'cd[value]': '1' } }] })])];
  const without = [v('accept', [hit('Meta', 'after', { events: [{ name: 'Lead', id: '1', params: {} }] })])];
  const none = [v('accept', [hit('Meta', 'after')])];
  const last = { findings: [], ...meta(withValue) };
  assert.ok(kinds(compare([], last, meta(without))).includes('value_gone'));
  assert.ok(kinds(compare([], last, meta(none))).includes('event_gone'));
});

test('the client table says what each platform did', () => {
  const rows = inventory([v('ignore', [hit('GA4', 'before', denied)]), v('reject', [hit('Meta', 'next')]), v('accept', [hit('Meta', 'after')])], client);
  assert.deepEqual(rows.find((r) => r.provider === 'Meta'), { site: 's', provider: 'Meta', before: 'nothing', reject: 'sends data', accept: 'sends data' });
  assert.equal(rows.find((r) => r.provider === 'GA4').before, 'no-cookie signal only');
});

test('a missing event keeps being reported until it comes back', () => {
  const lead = [v('accept', [hit('Meta', 'after', { events: [{ name: 'Lead', id: '1', params: {} }] })])];
  const none = [v('accept', [hit('Meta', 'after')])];
  const one = { findings: [], contents: contents(lead), hosts: {} };
  const second = compare([], one, meta(none));
  const two = { findings: second, contents: known(one.contents, contents(none)), hosts: {} };
  assert.equal(compare([], two, meta(none)).find((f) => f.item === 'Lead (1)').status, 'continuing');
  assert.equal(compare([], two, meta(lead)).find((f) => f.item === 'Lead (1)').status, 'fixed');
});
