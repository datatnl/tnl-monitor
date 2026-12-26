// One test visit: open a page as a new visitor, wait, answer the banner (or not), then open a second page.
import { classify, classifyCookie } from './providers.js';
import { attachBanner } from './banner.js';

const QUIET_MS = 2500;

export async function visit(browser, profile, site, pagePath, action, opts = {}) {
  const started = Date.now();
  const url = new URL(pagePath, site.origin).href;
  const nextUrl = new URL(site.next || '/', site.origin).href;
  const out = {
    site: site.id, page: pagePath, browser: profile.name, action, ok: false, error: null,
    status: null, banner: null, pressed: null, requests: [], cookies: {}, consentState: {}, taggedLinks: null, containers: [], screenshot: null,
  };
  const context = await browser.newContext({
    ...profile.context, locale: opts.locale || 'en-AU', timezoneId: opts.timezone || 'Australia/Sydney', serviceWorkers: 'block',
  });
  let phase = 'before';
  let lastRequest = Date.now();

  // Measurement requests are recorded and answered here, so test visits never reach the client's reports.
  await context.route('**/*', async (route) => {
    const r = route.request();
    const c = classify(r.url(), safeBody(r));
    if (c?.type === 'hit' && opts.holdHits !== false) {
      const origin = r.headers().origin;
      return route.fulfill({ status: 204, headers: origin ? { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' } : {} }).catch(() => {});
    }
    if (opts.fixtures) {
      const f = opts.fixtures(r.url());
      if (f) return route.fulfill(f).catch(() => {});
    }
    return route.continue().catch(() => {});
  });
  context.on('request', (r) => {
    const body = safeBody(r);
    const c = classify(r.url(), body);
    if (!c) return;
    lastRequest = Date.now();
    const u = new URL(r.url());
    out.requests.push({
      phase, at: Date.now() - started, host: u.hostname, path: u.pathname.slice(0, 120), kind: r.resourceType(),
      provider: c.provider, need: c.need, type: c.type, consent: c.consent, events: c.events,
    });
  });

  const settle = async (page, max) => {
    const until = Date.now() + max;
    lastRequest = Date.now();
    while (Date.now() < until && Date.now() - lastRequest < QUIET_MS) await page.waitForTimeout(200);
  };
  // Some sites hold scripts back until the visitor moves, so behave like one.
  const nudge = async (page) => {
    try {
      await page.mouse.move(200, 300); await page.mouse.move(420, 380);
      await page.evaluate(() => window.scrollBy(0, 500));
    } catch { /* page is navigating */ }
  };
  const snapshot = async (page, name) => {
    out.cookies[name] = (await context.cookies()).map((c) => ({ name: c.name, domain: c.domain, ...(classifyCookie(c.name) || {}) }));
    out.consentState[name] = await page.evaluate(() => {
      const e = window.google_tag_data?.ics?.entries;
      return e ? Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v.update ?? v.default ?? null])) : null;
    }).catch(() => null);
  };

  try {
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const banner = await attachBanner(page, site.banner);
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    out.status = res?.status() ?? null;
    if (out.status && out.status >= 400) throw new Error(`The page answered with ${out.status}`);
    await settle(page, 12000);
    await nudge(page);
    await settle(page, 12000);
    for (let i = 0; i < 20 && !banner.state.found; i++) await page.waitForTimeout(250);
    out.banner = banner.state.found;
    await snapshot(page, 'before');
    out.taggedLinks = await page.evaluate(() =>
      [...document.links].filter((a) => /[?&](__hstc|_gl|fbclid)=/.test(a.href)).map((a) => (/[?&](__hstc|_gl|fbclid)=/.exec(a.href) || [])[1]),
    ).then((x) => [...new Set(x)]).catch(() => []);
    out.containers = await page.evaluate(() => Object.keys(window.google_tag_manager || {}).filter((k) => /^(GTM|G|AW)-/.test(k))).catch(() => []);
    if (opts.screenshots) out.screenshot = await page.screenshot({ type: 'jpeg', quality: 45 }).catch(() => null);

    if (action !== 'ignore') {
      phase = 'after';
      out.pressed = await banner.press(action);
      await settle(page, 10000);
      await nudge(page);
      await settle(page, 5000);
      await snapshot(page, 'after');
    }
    phase = 'next';
    await page.goto(nextUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await settle(page, 10000);
    await nudge(page);
    await settle(page, 6000);
    await snapshot(page, 'next');
    out.ok = true;
  } catch (e) {
    out.error = String(e.message || e).split('\n')[0].slice(0, 300);
  } finally {
    await context.close().catch(() => {});
  }
  out.ms = Date.now() - started;
  return out;
}

function safeBody(r) {
  try { return r.postData(); } catch { return null; }
}
