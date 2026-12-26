import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, classifyCookie, googleConsent } from '../src/providers.js';

const is = (url, provider, type, body) => { const c = classify(url, body); assert.equal(c.provider, provider, url); assert.equal(c.type, type, url); return c; };

test('recognises the main platforms', () => {
  is('https://region1.google-analytics.com/g/collect?v=2&tid=G-7J2K9Q9H3H&en=page_view&gcs=G100', 'GA4', 'hit');
  is('https://data.client.com.au/g/collect?v=2&tid=G-7J2K9Q9H3H&en=page_view', 'GA4', 'hit');
  is('https://www.google-analytics.com/j/collect?v=1&tid=UA-123-1&t=pageview', 'Universal Analytics', 'hit');
  is('https://www.googletagmanager.com/gtm.js?id=GTM-5PBRQG8', 'Google Tag Manager', 'tool');
  is('https://www.googletagmanager.com/gtag/js?id=G-7J2K9Q9H3H', 'Google tag', 'library');
  is('https://googleads.g.doubleclick.net/pagead/viewthroughconversion/123/?label=x', 'Google Ads', 'hit');
  is('https://www.google.com/pagead/1p-conversion/123/?label=x', 'Google Ads', 'hit');
  is('https://www.google.com/ccm/collect?en=page_view', 'Google Ads', 'hit');
  is('https://www.google.com.au/ads/ga-audiences?t=sr&tid=G-1', 'Google Ads', 'hit');
  is('https://www.facebook.com/tr/?id=1&ev=PageView', 'Meta', 'hit');
  is('https://connect.facebook.net/en_US/fbevents.js', 'Meta', 'library');
  is('https://px.ads.linkedin.com/collect/?pid=8967444&fmt=js', 'LinkedIn', 'hit');
  is('https://snap.licdn.com/li.lms-analytics/insight.min.js', 'LinkedIn', 'library');
  is('https://track.hubspot.com/__ptq.gif?a=441663253', 'HubSpot', 'hit');
  is('https://js.hs-analytics.net/analytics/1/441663253.js', 'HubSpot', 'library');
  is('https://js.hsforms.net/forms/embed/v2.js', 'HubSpot forms', 'library');
  is('https://cmp.osano.com/abc/def/osano.js', 'Osano', 'tool');
  is('https://extreme-ip-lookup.com/json/', 'Visitor IP lookup', 'hit');
});

test('does not mistake ordinary requests for tracking', () => {
  for (const u of ['https://iccsydney.com.au/', 'https://www.google.com/maps/embed?pb=1', 'https://www.google.com/recaptcha/api.js', 'https://fonts.googleapis.com/css2', 'https://www.youtube.com/embed/x', 'https://www.facebook.com/ICCSyd', 'https://iccsydney.com.au/wp-json/collect']) {
    assert.notEqual(classify(u).type, 'hit', u);
  }
  assert.equal(classify('data:image/gif;base64,AAAA'), null);
});

test('reads several GA4 events from one request', () => {
  const c = classify('https://www.google-analytics.com/g/collect?v=2&tid=G-1&gcs=G111', 'en=page_view&ep.a=1\r\nen=purchase&epn.value=20&cu=AUD');
  assert.deepEqual(c.events.map((e) => e.name), ['page_view', 'purchase']);
  assert.equal(c.events[1].params.cu, 'AUD');
});

test('reads Google consent the right way round', () => {
  assert.deepEqual(googleConsent({ gcs: 'G100' }), { advertising: false, analytics: false });
  assert.deepEqual(googleConsent({ gcs: 'G101' }), { advertising: false, analytics: true });
  assert.deepEqual(googleConsent({ gcs: 'G110' }), { advertising: true, analytics: false });
  assert.equal(googleConsent({}), null);
});

test('recognises tracking cookies and ignores others', () => {
  assert.equal(classifyCookie('_ga_7J2K9Q9H3H').provider, 'GA4');
  assert.equal(classifyCookie('hubspotutk').provider, 'HubSpot');
  assert.equal(classifyCookie('osano_consentmanager'), null);
  assert.equal(classifyCookie('PHPSESSID'), null);
});
