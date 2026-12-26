// Turns recorded visits into findings. No guessing here: each finding is a rule and the evidence for it.

const SEVERITY = {
  sent_before_choice: 'high', sent_after_reject: 'high', granted_before_choice: 'high', granted_after_reject: 'high',
  cookie_before_choice: 'medium', cookie_after_reject: 'medium', links_tagged_before_choice: 'medium',
  missing_after_accept: 'medium', missing_in_browser: 'medium', event_gone: 'medium', value_gone: 'medium',
  banner_missing: 'medium', banner_button_failed: 'medium', visits_failed: 'medium',
  duplicate_page_view: 'low', legacy_analytics: 'low', new_third_party: 'low',
};

const TITLE = {
  sent_before_choice: (p) => `${p} receives data before the visitor chooses`,
  sent_after_reject: (p) => `${p} still receives data after the visitor rejects`,
  granted_before_choice: (p) => `${p} is told consent was given before the visitor chooses`,
  granted_after_reject: (p) => `${p} is told consent was given after the visitor rejects`,
  cookie_before_choice: (p) => `${p} sets a tracking cookie before the visitor chooses`,
  cookie_after_reject: (p) => `${p} sets a tracking cookie after the visitor rejects`,
  links_tagged_before_choice: (p) => `${p} adds a visitor ID to links before the visitor chooses`,
  missing_after_accept: (p) => `${p} does not fire after the visitor accepts`,
  missing_in_browser: (p) => `${p} does not fire in every browser`,
  event_gone: (p) => `${p} has stopped sending an event it sent last time`,
  value_gone: (p) => `${p} has stopped sending a value it sent last time`,
  banner_missing: () => 'The cookie banner did not appear',
  banner_button_failed: () => 'A cookie banner button did not work',
  visits_failed: () => 'Some test visits could not finish',
  duplicate_page_view: (p) => `${p} counts one page view more than once`,
  legacy_analytics: () => 'Old Universal Analytics tags are still sending',
  new_third_party: () => 'A new outside company is being contacted',
};

const tracked = (r) => r.type === 'hit' && (r.need === 'analytics' || r.need === 'advertising');

// Google tags may send a signal without cookies when consent is refused. That is allowed, so it isn't a fault.
export function verdict(r) {
  if (!r.consent) return 'sent';
  return r.consent[r.need] ? 'granted' : 'no_cookie_signal';
}

export function assess(visits, client) {
  const found = new Map();
  const add = (v, kind, provider, extra = '', evidence = {}) => {
    const key = [v.site, kind, provider || '-', extra].join('|');
    if (!found.has(key)) {
      found.set(key, { key, site: v.site, kind, provider: provider || null, item: extra || null, severity: SEVERITY[kind], title: TITLE[kind](provider), seen: new Set(), browsers: new Set(), pages: new Set(), evidence: [] });
    }
    const f = found.get(key);
    f.seen.add(`${v.page}|${v.browser}|${v.action}`); f.browsers.add(v.browser); f.pages.add(v.page);
    if (f.evidence.length < 4 && Object.keys(evidence).length) f.evidence.push({ page: v.page, browser: v.browser, visit: v.action, ...evidence });
  };
  const ev = (r) => ({ when: r.phase, seconds: +(r.at / 1000).toFixed(1), to: r.host + r.path, events: [...new Set(r.events.map((e) => e.name))].slice(0, 6), ids: [...new Set(r.events.map((e) => e.id).filter(Boolean))].slice(0, 4) });
  const optIn = client.defaultConsent !== 'granted';

  for (const v of visits) {
    if (!v.ok) { add(v, 'visits_failed', null, '', { error: v.error }); continue; }
    if (!v.banner) add(v, 'banner_missing', null, '', { status: v.status });
    if (v.action !== 'ignore' && v.pressed && !v.pressed.ok && v.banner) add(v, 'banner_button_failed', null, v.action, { why: v.pressed.why });
    const rejected = v.action === 'reject' && v.pressed?.ok;
    const accepted = v.action === 'accept' && v.pressed?.ok;

    for (const r of v.requests) {
      if (r.provider === 'Universal Analytics') add(v, 'legacy_analytics', r.provider, '', ev(r));
      if (!tracked(r)) continue;
      const beforeChoice = r.phase === 'before' || v.action === 'ignore';
      const kind = verdict(r);
      if (kind === 'no_cookie_signal') continue;
      if (beforeChoice && optIn) add(v, kind === 'granted' ? 'granted_before_choice' : 'sent_before_choice', r.provider, '', ev(r));
      if (rejected && r.phase !== 'before') add(v, kind === 'granted' ? 'granted_after_reject' : 'sent_after_reject', r.provider, '', ev(r));
    }

    const cookies = (name) => (v.cookies[name] || []).filter((c) => c.provider);
    const early = new Set(cookies('before').map((c) => c.name));
    if (optIn) for (const c of cookies('before')) add(v, 'cookie_before_choice', c.provider, '', { cookie: c.name, domain: c.domain });
    if (optIn && v.action === 'ignore') for (const c of cookies('next')) if (!early.has(c.name)) add(v, 'cookie_before_choice', c.provider, '', { cookie: c.name, domain: c.domain });
    if (rejected) {
      for (const phase of ['after', 'next']) for (const c of cookies(phase)) if (!early.has(c.name)) add(v, 'cookie_after_reject', c.provider, '', { cookie: c.name, domain: c.domain });
    }
    if (optIn && v.taggedLinks?.includes('__hstc')) add(v, 'links_tagged_before_choice', 'HubSpot', '', { parameter: '__hstc' });

    if (accepted) {
      const views = {};
      for (const r of v.requests) if (r.phase === 'next' && r.provider === 'GA4') for (const e of r.events) if (e.name === 'page_view') views[e.id] = (views[e.id] || 0) + 1;
      for (const [id, n] of Object.entries(views)) if (n > 1) add(v, 'duplicate_page_view', 'GA4', id, { id, times: n });
    }
  }

  // Tags that should fire once a visitor accepts.
  for (const site of client.sites) {
    const accepts = visits.filter((v) => v.site === site.id && v.ok && v.action === 'accept' && v.pressed?.ok);
    for (const p of site.expectAfterAccept || []) {
      const fired = (v) => v.requests.some((r) => r.provider === p && r.type === 'hit' && r.phase !== 'before' && verdict(r) !== 'no_cookie_signal');
      const missing = accepts.filter((v) => !fired(v));
      if (accepts.length && missing.length === accepts.length) missing.forEach((v) => add(v, 'missing_after_accept', p, '', { expected: p }));
      else {
        for (const b of new Set(accepts.map((v) => v.browser))) {
          const mine = accepts.filter((v) => v.browser === b);
          if (mine.every((v) => !fired(v))) mine.forEach((v) => add(v, 'missing_in_browser', p, b, { expected: p }));
        }
      }
    }
  }

  return [...found.values()].map((f) => ({ ...f, confirmed: f.seen.size >= 2, seen: f.seen.size, browsers: [...f.browsers], pages: [...f.pages] })).sort(bySeverity);
}

const order = { high: 0, medium: 1, low: 2 };
export const bySeverity = (a, b) => order[a.severity] - order[b.severity] || a.site.localeCompare(b.site) || a.title.localeCompare(b.title);

// What each platform did in each situation. This is the table a client can read.
export function inventory(visits, client) {
  const rows = [];
  for (const site of client.sites) {
    const mine = visits.filter((v) => v.site === site.id && v.ok);
    const names = [...new Set(mine.flatMap((v) => v.requests.filter(tracked).map((r) => r.provider)))].sort();
    for (const p of names) {
      const state = (pick) => {
        const s = new Set(mine.flatMap((v) => v.requests.filter((r) => tracked(r) && r.provider === p && pick(v, r)).map(verdict)));
        if (s.has('sent') || s.has('granted')) return 'sends data';
        return s.has('no_cookie_signal') ? 'no-cookie signal only' : 'nothing';
      };
      rows.push({
        site: site.id, provider: p,
        before: state((v, r) => r.phase === 'before' || v.action === 'ignore'),
        reject: state((v, r) => v.action === 'reject' && v.pressed?.ok && r.phase !== 'before'),
        accept: state((v, r) => v.action === 'accept' && v.pressed?.ok && r.phase !== 'before'),
      });
    }
  }
  return rows;
}

// The events each platform receives after "accept", and the business values inside them.
const business = (k) => /^(epn?\.|pr\d+$|cu$|cd\[|value$|currency$|conversionId$|content_|contents$|order_id$)/.test(k);
export function contents(visits) {
  const out = {};
  for (const v of visits) {
    if (!v.ok || v.action !== 'accept' || !v.pressed?.ok) continue;
    for (const r of v.requests) {
      if (!tracked(r) || r.phase === 'before' || verdict(r) === 'no_cookie_signal') continue;
      for (const e of r.events) {
        const key = [v.site, r.provider, e.id || '-', e.name].join('|');
        const set = (out[key] ||= new Set());
        Object.keys(e.params || {}).filter(business).forEach((k) => set.add(k));
      }
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, s]) => [k, [...s].sort()]));
}

export function outsideHosts(visits, client) {
  const own = client.sites.map((s) => new URL(s.origin).hostname.replace(/^www\./, ''));
  const out = {};
  for (const v of visits) for (const r of v.requests) {
    if (own.some((h) => r.host === h || r.host.endsWith('.' + h))) continue;
    (out[v.site] ||= new Set()).add(r.host);
  }
  return Object.fromEntries(Object.entries(out).map(([k, s]) => [k, [...s].sort()]));
}

// Compare with the last run: what is new, what is still there, what has been fixed.
export function compare(now, last, meta) {
  const { contents: c, hosts, visits, at } = meta;
  const findings = [...now];
  const siteOk = (site) => visits.some((v) => v.site === site && v.ok && v.action === 'accept' && v.pressed?.ok);
  const push = (site, kind, provider, item, evidence) => findings.push({ key: [site, kind, provider || '-', item].join('|'), site, kind, provider, item, severity: SEVERITY[kind], title: TITLE[kind](provider), seen: 1, confirmed: false, browsers: [], pages: [], evidence: [evidence] });

  if (last) {
    for (const [key, values] of Object.entries(last.contents || {})) {
      const [site, provider, id, name] = key.split('|');
      if (!siteOk(site)) continue;
      if (!c[key]) push(site, 'event_gone', provider, `${name} (${id})`, { event: name, id });
      else for (const val of values) if (!c[key].includes(val)) push(site, 'value_gone', provider, `${name}: ${val}`, { event: name, value: val, id });
    }
    for (const [site, list] of Object.entries(hosts)) for (const h of list) if (last.hosts?.[site] && !last.hosts[site].includes(h)) push(site, 'new_third_party', null, h, { host: h });
  }
  const before = new Map((last?.findings || []).filter((f) => f.status !== 'fixed').map((f) => [f.key, f]));
  for (const f of findings) {
    const old = before.get(f.key);
    f.status = !last ? 'first run' : old ? 'continuing' : 'new';
    f.firstSeen = old?.firstSeen || at;
  }
  const keys = new Set(findings.map((f) => f.key));
  for (const old of before.values()) {
    if (keys.has(old.key) || old.kind === 'new_third_party') continue;
    const checked = /_gone$|_after_accept$|_in_browser$/.test(old.kind) ? siteOk(old.site) : visits.some((v) => v.site === old.site && v.ok);
    if (checked) findings.push({ ...old, status: 'fixed', evidence: [] });
  }
  return findings.sort(bySeverity);
}

// Everything a client has sent so far. An event that disappears stays on this list, so it keeps being reported until it returns.
export function known(last, now) {
  const out = Object.fromEntries(Object.entries(last || {}).map(([k, x]) => [k, [...x]]));
  for (const [k, x] of Object.entries(now)) out[k] = [...new Set([...(out[k] || []), ...x])].sort();
  return out;
}

// Findings someone has looked at and decided to live with, listed in the client's settings with the reason.
export const accepted = (findings, client) => {
  const ok = new Set((client.accepted || []).map((a) => a.key));
  return findings.filter((f) => !ok.has(f.key));
};
