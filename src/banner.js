// Finds the cookie banner and presses Accept or Reject, using DuckDuckGo's open-source autoconsent rules.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(require.resolve('@duckduckgo/autoconsent')));
const script = fs.readFileSync(path.join(root, 'dist/autoconsent.playwright.js'), 'utf8');
const allRules = JSON.parse(fs.readFileSync(path.join(root, 'rules/rules.json'), 'utf8')).autoconsent;

// The parts of a banner that are on screen while it is waiting for an answer.
const visibleParts = (name) => (allRules.find((r) => r.name === name)?.detectPopup || []).map((d) => d.visible).filter((s) => typeof s === 'string');

export async function attachBanner(page, wanted) {
  const rules = wanted ? allRules.filter((r) => [].concat(wanted).includes(r.name)) : allRules;
  if (wanted && !rules.length) throw new Error(`No banner rule called ${wanted}`);
  const state = { found: null, frame: null, result: null, done: null, errors: [] };

  await page.exposeBinding('autoconsentSendMessage', async ({ frame }, msg) => {
    const send = (m) => frame.evaluate((x) => window.autoconsentReceiveMessage(x), m).catch(() => {});
    if (msg.type === 'init') {
      await send({
        type: 'initResp',
        config: {
          enabled: true, autoAction: null, disabledCmps: [], enablePrehide: false, enableCosmeticRules: false,
          enableGeneratedRules: !wanted, enableHeuristicDetection: false, detectRetries: 40, isMainWorld: true,
        },
        rules: { autoconsent: rules },
      });
    } else if (msg.type === 'eval') {
      let result = false;
      try { result = await frame.evaluate(msg.code); } catch { /* the frame has gone */ }
      await send({ id: msg.id, type: 'evalResp', result });
    } else if (msg.type === 'popupFound') {
      state.found = msg.cmp; state.frame = frame;
    } else if (msg.type === 'optInResult' || msg.type === 'optOutResult') {
      state.result = { action: msg.type === 'optInResult' ? 'accept' : 'reject', ok: msg.result };
    } else if (msg.type === 'autoconsentDone') {
      state.done = { hiddenOnly: !!msg.isCosmetic, clicks: msg.totalClicks ?? null };
    } else if (msg.type === 'autoconsentError') {
      state.errors.push(String(msg.details?.msg || JSON.stringify(msg.details)).slice(0, 200));
    }
  });
  await page.addInitScript({ content: script });

  return {
    state,
    async press(action, timeout = 15000) {
      if (!state.frame) return { ok: false, why: 'no banner was found' };
      await state.frame.evaluate((t) => window.autoconsentReceiveMessage({ type: t }), action === 'accept' ? 'optIn' : 'optOut');
      const until = Date.now() + timeout;
      while (!state.result && Date.now() < until) await page.waitForTimeout(100);
      if (!state.result) return { ok: false, why: 'the button did not respond' };
      if (!state.result.ok) return { ok: false, why: 'the button could not be pressed' };
      if (state.done?.clicks === 0 || state.done?.hiddenOnly) return { ok: false, why: 'the banner was hidden, not answered' };
      await page.waitForTimeout(1500);
      const open = await state.frame.evaluate((list) => list.some((s) => [...document.querySelectorAll(s)].some((e) => e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? e.offsetParent)), visibleParts(state.found)).catch(() => false);
      return open ? { ok: false, why: 'the banner stayed open after the button was pressed' } : { ok: true };
    },
  };
}
