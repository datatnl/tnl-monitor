# Working on tnl-monitor

- Claude runs this service on its own. Andrew reads the results.
- For the first month on ICC (from the first live run), findings go to Andrew and not to the client.
- Never give it write access to a client's GA4, Tag Manager or site.
- Test visits must not reach a client's reports. Keep `holdHits` on.
- A new kind of fault needs a planted example in `test/dummy-site.js` before it is relied on.
- Run `npm test` and `npm run selftest` before pushing. A push to `main` goes live if the tests pass.
- Write findings and reports in plain Australian English, with no em dashes.
