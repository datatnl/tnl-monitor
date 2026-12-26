// The hourly watch. Reads the two public files that control tracking on each site, and says if either has changed:
// the live Tag Manager version, and the cookie banner's settings file.
import { createHash } from 'node:crypto';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36 TNL-Monitor/0.1 (+https://tellnolies.com.au)';

export async function readUrl(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-AU' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${url} answered with ${res.status}`);
  return res.text();
}

export const gtmVersion = (js) => /"resource"\s*:\s*\{\s*"version"\s*:\s*"([^"]+)"/.exec(js)?.[1] || null;
export const bannerFiles = (html) => [...new Set([...html.matchAll(/(?:https?:)?\/\/cmp\.osano\.com\/[^"'\s\\]+?osano\.js/g)].map((m) => m[0].replace(/^\/\//, 'https://')))];

export async function look(client, read = readUrl) {
  const items = []; const errors = [];
  for (const site of client.sites) {
    const attempt = async (item, fn) => { try { const value = await fn(); if (!value) throw new Error('nothing found'); items.push({ site: site.id, item, value }); } catch (e) { errors.push(`${site.id} ${item}: ${e.message}`); } };
    if (site.gtm) await attempt('Tag Manager version', async () => gtmVersion(await read(`https://www.googletagmanager.com/gtm.js?id=${site.gtm}`)));
    if (site.banner === 'osano') {
      await attempt('banner settings', async () => {
        const [file] = bannerFiles(await read(site.origin + '/'));
        return file && createHash('sha256').update(await read(file)).digest('hex').slice(0, 16);
      });
    }
  }
  return { items, errors };
}

export function differences(items, last) {
  return items.map((i) => { const previous = last[`${i.site}|${i.item}`] ?? null; return { ...i, previous, changed: previous !== null && previous !== i.value }; });
}
