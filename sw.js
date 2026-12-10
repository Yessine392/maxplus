// MAX+ service worker : appli installable, rapide et utilisable hors ligne avec les dernières données vues.
const V='maxplus-v15',API='maxplus-api',TILES='maxplus-tiles';
const SHELL=['/','/manifest.webmanifest','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>![V,API,TILES].includes(k)).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
async function trim(name,max){const c=await caches.open(name);const ks=await c.keys();for(let i=0;i<ks.length-max;i++)await c.delete(ks[i])}
async function netFirst(req,name,ms,max){const c=await caches.open(name);
  try{const r=await Promise.race([fetch(req),new Promise((_,ko)=>setTimeout(()=>ko(new Error('timeout')),ms))]);if(r&&(r.ok||r.type==='opaque')){c.put(req,r.clone());if(max)trim(name,max)}else if(r&&r.status>=500){const hit=await c.match(req);if(hit)return hit}return r}
  catch(e){const hit=await c.match(req,{ignoreSearch:name===V&&new URL(req.url).pathname==='/'});if(hit)return hit;throw e}}
async function cacheFirst(req,name,max){const c=await caches.open(name);const hit=await c.match(req);if(hit)return hit;const r=await fetch(req);if(r&&(r.ok||r.type==='opaque')){c.put(req,r.clone());if(max)trim(name,max)}return r}
self.addEventListener('fetch',e=>{const req=e.request;if(req.method!=='GET')return;const u=new URL(req.url);
  if(u.origin===self.location.origin&&u.pathname.startsWith('/d/'))return e.respondWith(netFirst(req,API,8000,80));
  if(u.origin===self.location.origin&&u.pathname.startsWith('/api/'))return;
  if(u.origin===self.location.origin)return e.respondWith(netFirst(req,V,4000));
  if(u.hostname==='tile.openstreetmap.org')return e.respondWith(cacheFirst(req,TILES,400));
  if(/(^|\.)cdnjs\.cloudflare\.com$|fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))return e.respondWith(cacheFirst(req,V));
});
// Alertes push envoyées chaque matin par le serveur MAX+
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(x){d={title:'MAX+',body:e.data&&e.data.text()}}
  e.waitUntil(self.registration.showNotification(d.title||'MAX+',{body:d.body||'Nouvelles places à 0 €',icon:'/icon-192.png',badge:'/icon-192.png',tag:'maxplus-follow',renotify:true,data:{url:d.url||'/#suivis'}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const url=(e.notification.data&&e.notification.data.url)||'/#suivis';
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{for(const c of cs){if('focus' in c){c.navigate(url).catch(()=>{});return c.focus()}}return self.clients.openWindow(url)}))});
