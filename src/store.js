// Saves results. In Google Cloud they go to BigQuery; on a laptop they go to the "out" folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = (name, type = 'STRING', mode = 'NULLABLE') => ({ name, type, mode });
const TABLES = {
  runs: [S('run_id'), S('client'), S('reason'), S('version'), S('status'), S('started_at', 'TIMESTAMP'), S('finished_at', 'TIMESTAMP'), S('visits', 'INTEGER'), S('failed_visits', 'INTEGER'), S('high', 'INTEGER'), S('medium', 'INTEGER'), S('low', 'INTEGER'), S('error'), S('inventory'), S('contents'), S('hosts')],
  findings: [S('run_id'), S('client'), S('created_at', 'TIMESTAMP'), S('site'), S('finding_key'), S('kind'), S('provider'), S('item'), S('severity'), S('title'), S('status'), S('first_seen', 'TIMESTAMP'), S('confirmed', 'BOOLEAN'), S('seen', 'INTEGER'), S('browsers'), S('pages'), S('evidence')],
  visits: [S('run_id'), S('client'), S('created_at', 'TIMESTAMP'), S('site'), S('page'), S('browser'), S('action'), S('ok', 'BOOLEAN'), S('error'), S('status', 'INTEGER'), S('banner'), S('pressed'), S('ms', 'INTEGER'), S('containers'), S('consent_state'), S('cookies'), S('requests')],
  watch: [S('checked_at', 'TIMESTAMP'), S('client'), S('site'), S('item'), S('value'), S('previous'), S('changed', 'BOOLEAN')],
};
const J = JSON.stringify;

export function toRows(run) {
  const { runId, client } = run;
  const live = run.findings.filter((f) => f.status !== 'fixed');
  const count = (s) => live.filter((f) => f.severity === s).length;
  return {
    runs: [{ run_id: runId, client, reason: run.reason, version: run.version, status: run.status, started_at: run.startedAt, finished_at: run.finishedAt, visits: run.visits.length, failed_visits: run.visits.filter((v) => !v.ok).length, high: count('high'), medium: count('medium'), low: count('low'), error: run.error || null, inventory: J(run.inventory), contents: J(run.contents), hosts: J(run.hosts) }],
    findings: run.findings.map((f) => ({ run_id: runId, client, created_at: run.finishedAt, site: f.site, finding_key: f.key, kind: f.kind, provider: f.provider, item: f.item, severity: f.severity, title: f.title, status: f.status, first_seen: f.firstSeen, confirmed: f.confirmed, seen: f.seen, browsers: f.browsers.join(', '), pages: f.pages.join(', '), evidence: J(f.evidence) })),
    visits: run.visits.map((v) => ({
      run_id: runId, client, created_at: run.finishedAt, site: v.site, page: v.page, browser: v.browser, action: v.action, ok: v.ok, error: v.error, status: v.status, banner: v.banner, pressed: v.pressed ? J(v.pressed) : null, ms: v.ms, containers: v.containers.join(', '), consent_state: J(v.consentState), cookies: J(v.cookies),
      requests: J(v.requests.filter((r) => r.type !== 'other').map((r) => ({ phase: r.phase, at: r.at, to: r.host + r.path, provider: r.provider, type: r.type, consent: r.consent, events: r.events.map((e) => ({ name: e.name, id: e.id })) }))),
    })),
  };
}

function fromRows(r, findings) {
  return {
    runId: r.run_id, startedAt: r.started_at, contents: JSON.parse(r.contents || '{}'), hosts: JSON.parse(r.hosts || '{}'),
    findings: findings.map((f) => ({ key: f.finding_key, site: f.site, kind: f.kind, provider: f.provider, item: f.item, severity: f.severity, title: f.title, status: f.status, firstSeen: f.first_seen?.value || f.first_seen, confirmed: f.confirmed, seen: f.seen, browsers: f.browsers ? f.browsers.split(', ') : [], pages: f.pages ? f.pages.split(', ') : [], evidence: [] })),
  };
}

function localStore(dir) {
  const read = (t) => { try { return fs.readFileSync(path.join(dir, `${t}.ndjson`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const append = async (t, rows) => { if (!rows.length) return; fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, `${t}.ndjson`), rows.map((r) => J(r) + '\n').join('')); };
  return {
    where: dir, append,
    async lastRun(client) {
      const r = read('runs').filter((x) => x.client === client && x.status === 'ok').at(-1);
      return r ? fromRows(r, read('findings').filter((f) => f.run_id === r.run_id)) : null;
    },
    async changesToday(client) { return read('watch').filter((x) => x.client === client && x.changed && Date.now() - Date.parse(x.checked_at) < 864e5).length; },
    async lastWatch(client) { return Object.fromEntries(read('watch').filter((x) => x.client === client).map((x) => [`${x.site}|${x.item}`, x.value])); },
  };
}

async function bigQueryStore(projectId, datasetId, location) {
  const { BigQuery } = await import('@google-cloud/bigquery');
  const bq = new BigQuery({ projectId });
  const name = (t) => `\`${projectId}.${datasetId}.${t}\``;
  const query = async (sql, params) => {
    try { return (await bq.query({ query: sql, params, location }))[0]; } catch (e) {
      if (/Not found: Table/i.test(e.message)) return []; // nothing saved yet
      throw e;
    }
  };
  return {
    where: `${projectId}.${datasetId}`,
    async append(t, rows) {
      if (!rows.length) return;
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bq-')), `${t}.ndjson`);
      fs.writeFileSync(file, rows.map((r) => J(r)).join('\n'));
      const [job] = await bq.dataset(datasetId).table(t).load(file, { sourceFormat: 'NEWLINE_DELIMITED_JSON', schema: { fields: TABLES[t] }, createDisposition: 'CREATE_IF_NEEDED', writeDisposition: 'WRITE_APPEND', location });
      const bad = job.status?.errorResult;
      if (bad) throw new Error(`BigQuery refused ${t}: ${bad.message}`);
    },
    async lastRun(client) {
      const [r] = await query(`SELECT run_id, FORMAT_TIMESTAMP('%FT%TZ', started_at) started_at, contents, hosts FROM ${name('runs')} WHERE client = @client AND status = 'ok' ORDER BY 2 DESC LIMIT 1`, { client });
      return r ? fromRows(r, await query(`SELECT * EXCEPT(first_seen), FORMAT_TIMESTAMP('%FT%TZ', first_seen) first_seen FROM ${name('findings')} WHERE run_id = @id`, { id: r.run_id })) : null;
    },
    async changesToday(client) {
      const [r] = await query(`SELECT COUNTIF(changed) n FROM ${name('watch')} WHERE client = @client AND checked_at > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)`, { client });
      return Number(r?.n || 0);
    },
    async lastWatch(client) {
      const rows = await query(`SELECT site, item, value FROM ${name('watch')} WHERE client = @client QUALIFY ROW_NUMBER() OVER (PARTITION BY site, item ORDER BY checked_at DESC) = 1`, { client });
      return Object.fromEntries(rows.map((x) => [`${x.site}|${x.item}`, x.value]));
    },
  };
}

export async function openStore({ BQ_PROJECT, BQ_DATASET, BQ_LOCATION = 'australia-southeast1', OUT_DIR = 'out' } = process.env) {
  return BQ_DATASET ? bigQueryStore(BQ_PROJECT, BQ_DATASET, BQ_LOCATION) : localStore(OUT_DIR);
}

export async function saveScreenshots(run, bucket) {
  const shots = run.visits.filter((v) => v.screenshot);
  const nameOf = (v) => `${run.client}/${run.runId}/${v.site}${v.page.replace(/\W+/g, '_')}-${v.browser}-${v.action}.jpg`;
  if (!shots.length) return 0;
  if (bucket) {
    const { Storage } = await import('@google-cloud/storage');
    const b = new Storage().bucket(bucket);
    await Promise.all(shots.map((v) => b.file(nameOf(v)).save(v.screenshot, { contentType: 'image/jpeg', resumable: false })));
  } else {
    for (const v of shots) { const f = path.join('out', 'screenshots', nameOf(v)); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v.screenshot); }
  }
  return shots.length;
}
