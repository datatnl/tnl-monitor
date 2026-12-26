# tnl-monitor

Tell No Lies' own tracking and consent monitoring. The first part is the consent check, starting with ICC Sydney.

## What it does

A scripted browser visits each page as a new visitor three times: it ignores the cookie banner, rejects it, then accepts it. It does this as Chrome, Safari, Firefox and iPhone. Each visit records every tracking request, cookie and consent signal, on that page and the next one.

It then reports:

- what was sent before a choice, and after a rejection
- tags that don't fire after an acceptance, in all browsers or only some
- tracking cookies and visitor IDs that appear too early
- banners and buttons that don't work
- events, values or outside companies that have appeared or disappeared since the last run

Google tags may send a signal without cookies when consent is refused. That is allowed, so it isn't reported as a fault.

## Test visits stay out of client reports

Each measurement request is recorded, then answered inside the test browser, so it never reaches GA4, Meta or anyone else. A side effect is that cookies set by those companies' own servers are not seen. The browser name ends in `TNL-Monitor`, so a client can recognise the visits and allow them.

## How it proves itself

`test/dummy-site.js` is a set of pretend sites with 14 planted faults and one clean site. The check has to find all 14, in every browser, and report nothing on the clean site. This runs before a new version goes live and again at the start of every check. If it fails, the check stops and says so.

## Running it

| Command | What it does |
|---|---|
| `npm test` | Tests the rules |
| `npm run selftest` | Runs the check on the dummy sites |
| `node src/index.js check --client icc` | Full check |
| `node src/index.js check --client icc --sites cutaway --browsers chrome` | Part of a check |
| `node src/index.js watch --client icc` | Looks for a new Tag Manager version or new banner settings, and runs a full check if it finds one |

Without Google Cloud settings, results are saved to `out/`. A check of only some sites or browsers is saved as `partial`, and the next full check isn't compared with it.

## Where it runs

Google Cloud project `tnl-mcp`, in Sydney. `deploy/setup.sh` creates everything, once the GitHub repository is connected to Cloud Build.

| Piece | Name |
|---|---|
| Full check, Mondays 5am | Cloud Run job `tnl-monitor-check` |
| Look for changes, hourly | Cloud Run job `tnl-monitor-watch` |
| Results | BigQuery dataset `tnl-mcp.monitor`: `runs`, `findings`, `visits`, `watch`, and `builds` for the test result of each new version |
| Screenshots | Bucket `tnl-mcp-monitor-evidence` |
| New versions | Cloud Build trigger `tnl-monitor`, on every push to `main` |
| Emails to Andrew | A check failed, nothing has run for 3 hours, or a new version did not go live |

## Adding a client

Copy `config/icc.json`. Set the pages, the banner's name in DuckDuckGo's `autoconsent` rules, and the platforms that should fire after an acceptance. Use `"defaultConsent": "granted"` for a site that tracks until a visitor rejects. A finding someone has decided to live with goes in `accepted`, with its `key` and the reason.

## What it doesn't cover

Faults that affect only some real visitors, forms that are actually sent, embedded videos and maps, and pages that aren't listed. A server-side Tag Manager that hides GA4 behind a changed address won't be recognised. It is technical evidence, not legal advice.
