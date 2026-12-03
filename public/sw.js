// ULM service worker: shows a push notification and opens the page it points to; and, when a page can't be reached and the person kept something for use
// without internet (Settings), shows that instead. It never keeps or changes a page or a reply itself: what is kept is put there by the app (lib/offline).

// Only a path inside this app is ever opened. The same rule as lib/notifications/app-path.ts (that file cannot be imported here; a test runs
// both against the same list of links): exactly one leading "/", no backslash, no control character, and once resolved against this app's own
// origin it must still be on that origin (a browser reads "\" as "/" and drops tabs and line breaks).
function appPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) return false;
  if (value.charAt(0) !== "/" || value.charAt(1) === "/") return false;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    return new URL(value, self.location.origin).origin === self.location.origin;
  } catch (e) {
    return false;
  }
}
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title.slice(0, 100) : "ULM";
  const body = typeof data.body === "string" ? data.body.slice(0, 200) : "";
  const url = appPath(data.url) ? data.url : "/";
  event.waitUntil(self.registration.showNotification(title, { body, data: { url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = event.notification.data ? event.notification.data.url : undefined;
  const url = appPath(link) ? link : "/";
  event.waitUntil(self.clients.openWindow(url));
});

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// The page shown without internet. Plain HTML with its own script: it reads what the app kept in this browser and writes it as TEXT only.
const OFFLINE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ULM without internet</title>
<style>:root{color-scheme:light dark}body{font:17px/1.6 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1rem;overflow-wrap:anywhere}button,summary{min-height:44px;font:inherit;cursor:pointer}button{padding:0 1rem;margin:.25rem .5rem .25rem 0}section{border-top:1px solid #8888;padding:.75rem 0}h1{font-size:1.4rem}h2{font-size:1.15rem}h3{font-size:1rem;margin:.5rem 0}small{opacity:.8}</style></head>
<body><h1>ULM without internet</h1><p id="note">Loading what is kept in this browser…</p><p><button id="retry">Try the internet again</button></p><main id="main"></main>
<script>
var main=document.getElementById("main"),note=document.getElementById("note");
document.getElementById("retry").onclick=function(){location.reload()};
function el(tag,text,parent){var e=document.createElement(tag);if(text)e.textContent=text;(parent||main).appendChild(e);return e}
function say(text,button){if(!("speechSynthesis" in window)){button.remove();return}button.onclick=function(){if(speechSynthesis.speaking){speechSynthesis.cancel();return}(text.match(/[^.!?]+[.!?]*/g)||[text]).forEach(function(s){speechSynthesis.speak(new SpeechSynthesisUtterance(s))})}}
caches.match("/offline-pack.json",{cacheName:"ulm-offline"}).then(function(r){return r.json()}).then(function(p){
note.textContent="Kept on "+new Date(p.madeAt).toLocaleString()+". Practice here isn't saved and doesn't change your reviews.";
var c=el("section");el("h2","Cards ("+p.cards.length+")",c);if(!p.cards.length)el("p","No cards were due when this was kept.",c);
p.cards.forEach(function(k){var d=el("details","",c);el("summary",k.prompt,d);el("p",k.answer,d)});
var t=el("section");el("h2","Stories ("+p.stories.length+")",t);if(!p.stories.length)el("p","No stories were kept.",t);
p.stories.forEach(function(s){var d=el("details","",t);el("summary",s.title,d);el("small",s.book,d);say(s.title+". "+s.story,el("button","Read aloud or stop",d));s.story.split(/\\n+/).forEach(function(x){el("p",x,d)})});
var i=el("section");el("h2","Ideas ("+p.ideas.length+")",i);if(!p.ideas.length)el("p","No ideas were kept.",i);
p.ideas.forEach(function(x){var d=el("details","",i);el("summary",x.title,d);el("small",x.book,d);if(x.why){el("h3","Why it works",d);el("p",x.why,d)}if(x.action){el("h3","Try this",d);el("p",x.action,d)}})
}).catch(function(){note.textContent="What was kept can't be read. Download it again in Settings when you have internet."});
</script></body></html>`;

// Only opening a page, and only when the network fails: everything else, and every reply the server gives, is left exactly as it is.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  event.respondWith(
    fetch(request).catch(async (problem) => {
      const kept = await caches.match("/offline-pack.json", { cacheName: "ulm-offline" });
      if (!kept) throw problem;
      return new Response(OFFLINE_PAGE, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
        },
      });
    }),
  );
});
