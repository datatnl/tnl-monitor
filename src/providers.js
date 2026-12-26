// Works out who a request goes to, and whether it carries visitor data ("hit") or only loads a script ("library").
// need: the consent the platform requires. 'none' means it is allowed without a choice.

const q = (u) => Object.fromEntries(u.searchParams);
const host = (u, ...names) => names.some((n) => u.hostname === n || u.hostname.endsWith('.' + n));

function bodyParams(body) {
  if (!body) return {};
  const text = String(body);
  if (text.trim().startsWith('{')) {
    try { return JSON.parse(text); } catch { return {}; }
  }
  try { return Object.fromEntries(new URLSearchParams(text)); } catch { return {}; }
}

// GA4 can send several events in one request, one per line of the body.
function ga4Events(u, body) {
  const base = q(u);
  const lines = String(body || '').split(/\r?\n/).filter(Boolean);
  const rows = lines.length ? lines.map((l) => ({ ...base, ...bodyParams(l) })) : [base];
  return rows.filter((r) => r.en).map((r) => ({ name: r.en, id: base.tid, params: r }));
}

// Google writes consent as G1xy: x is advertising, y is analytics, 1 is allowed.
export function googleConsent(params) {
  const m = /^G1([01-])([01-])$/.exec(params.gcs || '');
  if (!m) return null;
  return { advertising: m[1] === '1', analytics: m[2] === '1' };
}

const RULES = [
  // Consent tools and tag managers
  { name: 'Osano', need: 'none', type: 'tool', test: (u) => host(u, 'osano.com') },
  { name: 'Truyo', need: 'none', type: 'tool', test: (u) => host(u, 'truyo.com') },
  { name: 'Consent tool', need: 'none', type: 'tool', test: (u) => host(u, 'cookielaw.org', 'onetrust.com', 'cookiebot.com', 'privacy-center.org', 'usercentrics.eu', 'cookieyes.com', 'termly.io', 'iubenda.com') },
  { name: 'Google Tag Manager', need: 'none', type: 'tool', test: (u) => u.pathname.endsWith('/gtm.js') },

  // Google
  {
    name: 'GA4', need: 'analytics', type: 'hit',
    test: (u) => /\/g\/collect$/.test(u.pathname) && /^G-/.test(u.searchParams.get('tid') || ''),
    read: (u, body) => ({ consent: googleConsent(q(u)), events: ga4Events(u, body) }),
  },
  { name: 'Universal Analytics', need: 'analytics', type: 'hit', test: (u) => /\/(r\/|j\/)?collect$/.test(u.pathname) && /^UA-/.test(u.searchParams.get('tid') || '') },
  {
    name: 'Google Ads', need: 'advertising', type: 'hit',
    test: (u) =>
      (host(u, 'googleadservices.com', 'google.com', 'googleads.g.doubleclick.net', 'google.com.au') && /\/(pagead|ccm|rmkt)\/.*(conversion|collect|1p-|viewthrough|landing)/.test(u.pathname)),
    read: (u) => ({ consent: googleConsent(q(u)), events: [{ name: 'conversion or remarketing', params: q(u) }] }),
  },
  { name: 'Google Ads', need: 'advertising', type: 'hit', test: (u) => /(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/ads/ga-audiences' },
  {
    name: 'Google Marketing Platform', need: 'advertising', type: 'hit',
    test: (u) => (host(u, 'doubleclick.net') && /(activity|\/ddm\/|\/r\/collect|\/g\/collect|activityi)/.test(u.pathname)),
    read: (u) => ({ consent: googleConsent(q(u)), events: [{ name: 'activity', params: q(u) }] }),
  },
  { name: 'Google tag', need: 'none', type: 'library', test: (u) => host(u, 'googletagmanager.com', 'google-analytics.com') },

  // Advertising
  { name: 'Meta', need: 'advertising', type: 'hit', test: (u) => host(u, 'facebook.com') && /^\/tr\/?$/.test(u.pathname), read: (u, b) => { const p = { ...q(u), ...bodyParams(b) }; return { events: [{ name: p.ev || 'PageView', id: p.id, params: p }] }; } },
  { name: 'Meta', need: 'advertising', type: 'library', test: (u) => host(u, 'connect.facebook.net') },
  { name: 'LinkedIn', need: 'advertising', type: 'hit', test: (u) => host(u, 'px.ads.linkedin.com', 'px4.ads.linkedin.com', 'dc.ads.linkedin.com'), read: (u) => { const p = q(u); return { events: [{ name: p.conversionId ? 'conversion' : 'page view', id: p.pid, params: p }] }; } },
  { name: 'LinkedIn', need: 'advertising', type: 'library', test: (u) => host(u, 'snap.licdn.com') },
  { name: 'TikTok', need: 'advertising', type: 'hit', test: (u) => host(u, 'analytics.tiktok.com') && /\/api\//.test(u.pathname), read: (u, b) => { const p = bodyParams(b); return { events: [{ name: p.event || 'event', id: p.context?.pixel?.code, params: p.properties || {} }] }; } },
  { name: 'TikTok', need: 'advertising', type: 'library', test: (u) => host(u, 'analytics.tiktok.com') },
  { name: 'Microsoft Ads', need: 'advertising', type: 'hit', test: (u) => host(u, 'bat.bing.com') && /\/action/.test(u.pathname), read: (u) => ({ events: [{ name: u.searchParams.get('evt') || 'event', id: u.searchParams.get('ti'), params: q(u) }] }) },
  { name: 'Microsoft Ads', need: 'advertising', type: 'library', test: (u) => host(u, 'bat.bing.com', 'bat.bing.net') },
  { name: 'Pinterest', need: 'advertising', type: 'hit', test: (u) => host(u, 'ct.pinterest.com'), read: (u) => ({ events: [{ name: u.searchParams.get('event') || 'event', id: u.searchParams.get('tid'), params: q(u) }] }) },
  { name: 'Snapchat', need: 'advertising', type: 'hit', test: (u) => host(u, 'tr.snapchat.com') },
  { name: 'X', need: 'advertising', type: 'hit', test: (u) => (host(u, 't.co', 'analytics.twitter.com') && /adsct/.test(u.pathname)) },
  { name: 'Reddit', need: 'advertising', type: 'hit', test: (u) => host(u, 'alb.reddit.com') },
  { name: 'The Trade Desk', need: 'advertising', type: 'hit', test: (u) => host(u, 'adsrvr.org') },
  { name: 'Criteo', need: 'advertising', type: 'hit', test: (u) => host(u, 'criteo.com', 'criteo.net') },
  { name: 'Yahoo', need: 'advertising', type: 'hit', test: (u) => host(u, 'sp.analytics.yahoo.com', 'ads.yahoo.com') },
  { name: 'Spotify Ads', need: 'advertising', type: 'hit', test: (u) => host(u, 'pixels.spotify.com') },

  // CRM and analytics
  { name: 'HubSpot', need: 'analytics', type: 'hit', test: (u) => /^track[a-z0-9-]*\.hubspot\.com$/.test(u.hostname) || (host(u, 'hubspot.com') && /__p?t[oq]?\.gif/.test(u.pathname)), read: (u) => ({ events: [{ name: 'page view', id: u.searchParams.get('a'), params: q(u) }] }) },
  { name: 'HubSpot', need: 'analytics', type: 'library', test: (u) => host(u, 'hs-analytics.net') },
  { name: 'HubSpot banner', need: 'none', type: 'tool', test: (u) => host(u, 'hs-banner.com') },
  { name: 'HubSpot forms', need: 'none', type: 'library', test: (u) => host(u, 'hsforms.net', 'hsforms.com', 'hs-scripts.com', 'hscollectedforms.net', 'hubspot.com', 'hubapi.com', 'hsadspixel.net', 'usemessages.com', 'hsappstatic.net', 'hubspotusercontent.net') },
  { name: 'Microsoft Clarity', need: 'analytics', type: 'hit', test: (u) => host(u, 'clarity.ms') && /collect/.test(u.pathname) },
  { name: 'Hotjar', need: 'analytics', type: 'hit', test: (u) => host(u, 'hotjar.com', 'hotjar.io') && !/\.js$/.test(u.pathname) },
  { name: 'Insightech', need: 'analytics', type: 'hit', test: (u) => host(u, 'insightech.com') && !/\.js$/.test(u.pathname) },
  { name: 'Visitor IP lookup', need: 'analytics', type: 'hit', test: (u) => host(u, 'extreme-ip-lookup.com', 'ipapi.co', 'ip-api.com', 'ipinfo.io', 'ipify.org') },
];

export function classify(url, body) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  for (const r of RULES) {
    if (!r.test(u)) continue;
    const extra = r.read ? r.read(u, body) : {};
    return { provider: r.name, need: r.need, type: r.type, consent: extra.consent || null, events: extra.events || [] };
  }
  return { provider: null, need: 'unknown', type: 'other', consent: null, events: [] };
}

// Cookies that identify a visitor for analytics or advertising.
const COOKIES = [
  [/^_ga(_|$)/, 'GA4', 'analytics'], [/^_gid$/, 'Universal Analytics', 'analytics'], [/^FPID$|^FPLC$/, 'GA4', 'analytics'],
  [/^_gcl_/, 'Google Ads', 'advertising'], [/^(IDE|test_cookie)$/, 'Google Marketing Platform', 'advertising'],
  [/^_fb[pc]$|^fr$/, 'Meta', 'advertising'], [/^(li_|bcookie|lidc|UserMatchHistory|AnalyticsSyncHistory|ln_or)/, 'LinkedIn', 'advertising'],
  [/^_ttp$|^_tt_/, 'TikTok', 'advertising'], [/^_uet(s|v)id|^MUID$/, 'Microsoft Ads', 'advertising'], [/^_pin_unauth|^_pinterest/, 'Pinterest', 'advertising'],
  [/^(hubspotutk|__hstc|__hssc|__hssrc)$/, 'HubSpot', 'analytics'], [/^_cl(ck|sk)$|^CLID$/, 'Microsoft Clarity', 'analytics'], [/^_hj/, 'Hotjar', 'analytics'], [/^_scid/, 'Snapchat', 'advertising'],
];

export function classifyCookie(name) {
  const c = COOKIES.find(([re]) => re.test(name));
  return c ? { provider: c[1], need: c[2] } : null;
}
