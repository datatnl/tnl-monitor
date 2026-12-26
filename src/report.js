// A plain summary of one run, for people.
const when = (iso) => new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'medium', timeStyle: 'short' });

export function report(run, client) {
  const name = (id) => client.sites.find((s) => s.id === id)?.name || id;
  const live = run.findings.filter((f) => f.status !== 'fixed');
  const L = [`# ${client.name}: consent check`, '', `Run ${when(run.startedAt)} (Sydney). ${run.visits.filter((v) => v.ok).length} of ${run.visits.length} test visits finished.`, ''];
  const bad = live.filter((f) => f.severity === 'high').length;
  L.push(live.length ? `${live.length} findings, ${bad} of them serious.` : 'No findings.', '');
  for (const site of client.sites) {
    const mine = run.findings.filter((f) => f.site === site.id);
    const rows = run.inventory.filter((r) => r.site === site.id);
    if (!mine.length && !rows.length) continue;
    L.push(`## ${name(site.id)}`, '');
    if (rows.length) {
      L.push('| Platform | Before a choice | After reject | After accept |', '|---|---|---|---|');
      rows.forEach((r) => L.push(`| ${r.provider} | ${r.before} | ${r.reject} | ${r.accept} |`));
      L.push('');
    }
    for (const f of mine) {
      const e = f.evidence[0];
      const proof = e ? Object.entries(e).filter(([k]) => !['page', 'browser', 'visit'].includes(k)).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(', ') : v}`).filter((x) => !/ $/.test(x)).join('; ') : '';
      L.push(`- **${f.title}** (${f.severity}, ${f.status}${f.confirmed ? '' : ', seen once'})${f.item ? `: ${f.item}` : ''}. ${f.browsers.length ? `Browsers: ${f.browsers.join(', ')}. ` : ''}${proof ? `Example: ${proof}.` : ''}`);
    }
    L.push('');
  }
  L.push('Not covered: faults that affect only some real visitors, forms that are actually sent, and tags on pages that were not visited.', '');
  return L.join('\n');
}
