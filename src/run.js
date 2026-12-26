// Runs every visit for a client and works out the findings.
import { visit } from './visit.js';
import { PROFILES, launch } from './browsers.js';
import { accepted, assess, compare, contents, inventory, known, outsideHosts } from './assess.js';

export async function check(client, { browsers = Object.keys(PROFILES), sites, last = null, concurrency = 3, log = () => {}, ...opts } = {}) {
  const at = new Date().toISOString();
  const actions = ['ignore', 'reject', 'accept'];
  const visits = [];
  const wanted = client.sites.filter((s) => !sites || sites.includes(s.id));
  for (const name of browsers) {
    const profile = PROFILES[name];
    const jobs = wanted.flatMap((site) => site.pages.flatMap((page) => actions.map((action) => ({ site, page, action }))));
    const browser = await launch(profile);
    const worker = async () => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        const settings = { locale: client.locale, timezone: client.timezone, ...opts };
        let v = await visit(browser, profile, j.site, j.page, j.action, settings);
        if (!v.ok) v = await visit(browser, profile, j.site, j.page, j.action, settings); // one retry
        log(`${v.ok ? 'ok  ' : 'FAIL'} ${name} ${j.site.id} ${j.page} ${j.action} ${v.ok ? '' : v.error}`);
        visits.push(v);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    await browser.close();
  }
  const c = contents(visits);
  const hosts = outsideHosts(visits, client);
  const scoped = { ...client, sites: wanted };
  const findings = accepted(compare(assess(visits, scoped), last, { contents: c, hosts, visits, at }), client);
  return { client: client.id, startedAt: at, finishedAt: new Date().toISOString(), visits, findings, contents: known(last?.contents, c), hosts, inventory: inventory(visits, scoped) };
}
