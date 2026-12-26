// Three pretend websites. "clean" does everything right, "faulty" has a planted fault of each kind,
// and "broken" has a reject button that does nothing and a page with no banner.
// They are served from memory, so nothing reaches the internet.

const GA = (id, name, gcs, extra = '') => `https://www.google-analytics.com/g/collect?v=2&tid=${id}&en=${name}&gcs=${gcs}${extra}`;

const page = (faulty, path) => `<!doctype html><html><head><title>Dummy</title></head><body>
<h1>Dummy ${faulty ? 'faulty' : 'clean'} site</h1><a id="out" href="https://other.test/">Other site</a><div style="height:2000px"></div>
${path === '/no-banner/' ? '<div hidden>' : ''}<div class="osano-cm-window"><div class="osano-cm-dialog" style="position:fixed;bottom:0;left:0;right:0;background:#fff;padding:20px;z-index:9">
 Cookies? <button class="osano-cm-accept">Accept</button> <button class="osano-cm-deny">Deny Non-Essential</button></div></div>${path === '/no-banner/' ? '</div>' : ''}
<script>
const faulty=${faulty};
const send=(u)=>fetch(u,{mode:'no-cors',keepalive:true}).catch(()=>{});
const beacon=(u,b)=>navigator.sendBeacon(u,b);
const get=(k)=>(document.cookie.split('; ').find(c=>c.startsWith(k+'='))||'').split('=')[1];
const set=(k,v)=>{document.cookie=k+'='+v+'; path=/'};
const choice=get('choice');
window.google_tag_data={ics:{entries:{ad_storage:{default:false},analytics_storage:{default:false}}}};
window.Osano={cm:{dialogOpen:!choice&&location.pathname!=='/no-banner/'}};
const dialog=document.querySelector('.osano-cm-dialog');
if(choice) dialog.classList.add('osano-cm-dialog--hidden'), dialog.style.display='none';
function accepted(){
  google_tag_data.ics.entries.analytics_storage.update=true;
  beacon('${GA('G-DUMMY1', '', 'G111').replace('&en=', '')}','en=page_view&ep.page_type=home\\r\\nen=view_item&epn.value=10&cu=AUD');
  if(faulty) send('${GA('G-DUMMY1', 'page_view', 'G111')}');
  new Image().src='https://www.facebook.com/tr/?id=123&ev=PageView&cd[value]=10&cd[currency]=AUD';
  set('_ga','GA1.1.1'); set('_fbp','fb.1');
  if(!faulty) beacon('https://analytics.tiktok.com/api/v2/pixel',JSON.stringify({event:'Pageview',context:{pixel:{code:'T1'}}}));
}
function rejected(){
  send('${GA('G-DUMMY1', 'page_view', 'G100')}');
  if(faulty) send('https://bat.bing.com/action/0?ti=55&evt=pageLoad');
  if(faulty&&choice) new Image().src='https://www.facebook.com/tr/?id=123&ev=PageView';
  if(faulty) set('_uetsid','abc');
}
if(!choice){
  send(faulty?'${GA('G-DUMMY1', 'page_view', 'G111')}':'${GA('G-DUMMY1', 'page_view', 'G100')}');
  if(faulty){
    new Image().src='https://px.ads.linkedin.com/collect/?pid=99&fmt=gif';
    send('https://extreme-ip-lookup.com/json/');
    send('https://www.google-analytics.com/collect?v=1&tid=UA-1-1&t=pageview');
    set('hubspotutk','xyz');
    document.getElementById('out').href+='?__hstc=1.2.3';
  }
}
if(choice==='yes') accepted(); if(choice==='no') rejected();
const answer=(v,f)=>()=>{ if(location.pathname==='/stuck/'&&v==='no') return; set('choice',v); Osano.cm.dialogOpen=false; dialog.classList.add('osano-cm-dialog--hidden'); dialog.style.display='none'; f(); };
document.querySelector('.osano-cm-accept').onclick=answer('yes',accepted);
document.querySelector('.osano-cm-deny').onclick=answer('no',rejected);
</script></body></html>`;

export function fixtures(url) {
  const u = new URL(url);
  if (/^(clean|faulty|broken)\.test$/.test(u.hostname)) {
    if (u.pathname === '/favicon.ico') return { status: 204 };
    return { status: 200, contentType: 'text/html', body: page(u.hostname === 'faulty.test', u.pathname) };
  }
  return { status: 204 };
}

const site = (id) => ({ id, name: id, origin: `https://${id}.test`, banner: 'osano', pages: ['/', '/about/'], next: '/next/', expectAfterAccept: ['GA4', 'Meta', 'TikTok'] });
export const dummyClient = { id: 'dummy', name: 'Dummy', defaultConsent: 'denied', locale: 'en-AU', timezone: 'Australia/Sydney', sites: [site('clean'), site('faulty'), { ...site('broken'), pages: ['/stuck/', '/no-banner/'] }] };

export const PLANTED = [
  'faulty|sent_before_choice|LinkedIn|', 'faulty|sent_before_choice|Visitor IP lookup|', 'faulty|granted_before_choice|GA4|',
  'faulty|sent_after_reject|Microsoft Ads|', 'faulty|sent_after_reject|Meta|',
  'faulty|cookie_before_choice|HubSpot|', 'faulty|cookie_after_reject|Microsoft Ads|', 'faulty|links_tagged_before_choice|HubSpot|',
  'faulty|missing_after_accept|TikTok|', 'faulty|duplicate_page_view|GA4|G-DUMMY1', 'faulty|legacy_analytics|Universal Analytics|',
  'faulty|sent_before_choice|Universal Analytics|',
  'broken|banner_button_failed|-|reject', 'broken|banner_missing|-|',
];
