import { chromium, firefox, webkit, devices } from 'playwright';

const MARK = ' TNL-Monitor/0.1 (+https://tellnolies.com.au)';
const as = (d) => ({ ...devices[d], userAgent: devices[d].userAgent + MARK });

// The mark at the end of the browser name lets a client recognise our visits and allow them through.
export const PROFILES = {
  chrome: { name: 'chrome', engine: chromium, context: as('Desktop Chrome') },
  safari: { name: 'safari', engine: webkit, context: as('Desktop Safari') },
  firefox: { name: 'firefox', engine: firefox, context: as('Desktop Firefox') },
  iphone: { name: 'iphone', engine: webkit, context: as('iPhone 15') },
};

export async function launch(profile) {
  const chromePath = profile.engine === chromium ? process.env.CHROME_PATH : undefined;
  return profile.engine.launch({ headless: true, executablePath: chromePath || undefined });
}
