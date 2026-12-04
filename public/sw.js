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
<style>:root{color-scheme:light dark}body{font:17px/1.6 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1rem;overflow-wrap:anywhere}button,summary{min-height:44px;font:inherit;cursor:pointer}button{padding:0 1rem;margin:.25rem .5rem .25rem 0}section{border-top:1px solid #8888;padding:.75rem 0}h1{font-size:1.4rem}h2{font-size:1.15rem}h3{font-size:1rem;margin:.5rem 0}small{opacity:.8}#bar{position:sticky;bottom:0;background:Canvas;border-top:1px solid #8888;padding:.25rem 0}#bar p{margin:.25rem 0;font-size:.9rem}</style></head>
<body><h1>ULM without internet</h1><p id="note">Loading what is kept in this browser…</p><p><button id="retry">Try the internet again</button></p><div id="hands"></div><main id="main"></main>
<script>
var main=document.getElementById("main"),hands=document.getElementById("hands"),note=document.getElementById("note");
document.getElementById("retry").onclick=function(){location.reload()};
function el(tag,text,parent){var e=document.createElement(tag);if(text)e.textContent=text;(parent||main).appendChild(e);return e}
var canSpeak="speechSynthesis" in window&&"SpeechSynthesisUtterance" in window;
function pieces(text){return text.match(/[^.!?]+[.!?]*/g)||[text]}
// one listen button inside a card
function listen(text,button){if(!canSpeak){button.remove();return}button.onclick=function(){if(speechSynthesis.speaking){speechSynthesis.cancel();return}pieces(text).forEach(function(s){speechSynthesis.speak(new SpeechSynthesisUtterance(s))})}}
// auto-advance: stories, podcast parts and ideas, one after another
var queue=[],at=0,playing=false,turn=0,startButton=null,said=null,audio=null;
function silence(){var rate=8000,n=10*rate,buffer=new ArrayBuffer(44+n),v=new DataView(buffer);function text(p,s){for(var i=0;i<s.length;i++)v.setUint8(p+i,s.charCodeAt(i))}
text(0,"RIFF");v.setUint32(4,36+n,true);text(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate,true);v.setUint16(32,1,true);v.setUint16(34,8,true);text(36,"data");v.setUint32(40,n,true);new Uint8Array(buffer,44).fill(128);return new Blob([buffer],{type:"audio/wav"})}
// lock-screen and headphone buttons: a voice alone gives a phone nothing to control, so a silent sound plays with it (as in the app, use-lock-screen.ts)
function lock(on){if(!("mediaSession" in navigator))return;var m=navigator.mediaSession;
if(on){if(!audio){audio=new Audio(URL.createObjectURL(silence()));audio.loop=true}var r=audio.play();if(r&&r.catch)r.catch(function(){});if("MediaMetadata" in window)m.metadata=new MediaMetadata({title:queue[at].title,artist:"ULM",album:queue[at].album})}else if(audio){audio.pause()}
if(audio)m.playbackState=on?"playing":"paused";
[["play",function(){play(at)}],["pause",function(){stop("Paused.")}],["nexttrack",function(){move(1)}],["previoustrack",function(){move(-1)}]].forEach(function(a){try{m.setActionHandler(a[0],a[1])}catch(e){}})}
function paint(words){if(!startButton)return;startButton.textContent=playing?"Pause":"Start auto-advance";said.textContent=(queue.length?(at+1)+" of "+queue.length+": "+queue[at].title+". ":"")+(words||"")}
function show(i){queue.forEach(function(q,k){if(k!==i)q.box.open=false});var box=queue[i].box;box.open=true;var still=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;if(box.scrollIntoView)box.scrollIntoView({block:"start",behavior:still?"auto":"smooth"})}
function stop(words){turn++;if(canSpeak)speechSynthesis.cancel();playing=false;lock(false);paint(words)}
function play(i){var mine=++turn;speechSynthesis.cancel();at=i;playing=true;show(i);lock(true);paint("Reading.");
var parts=pieces(queue[i].text),left=parts.length;parts.forEach(function(s){var u=new SpeechSynthesisUtterance(s);u.onend=function(){if(mine!==turn)return;if(--left===0){if(at+1<queue.length)play(at+1);else{at=0;stop("Reached the end.")}}};u.onerror=function(){if(mine!==turn)return;stop("This browser couldn't read it aloud.")};speechSynthesis.speak(u)})}
function move(by){var to=at+by;if(to<0||to>=queue.length)return;if(playing)play(to);else{at=to;show(to);paint("")}}
function controls(){if(!canSpeak||!queue.length)return;var c=el("section","",hands);el("h2","Hands-free",c);el("p","Reads the stories, then the podcast parts, then the ideas with this browser's voice, one after another. A touch or key anywhere but its buttons, at the bottom of the screen, pauses it. A locked phone may stop the browser voice.",c);
// the buttons stay at the bottom of the screen: reading scrolls to each item, and reaching for them must not need a scroll (which pauses)
var bar=el("div","",document.body);bar.id="bar";
el("button","Previous",bar).onclick=function(){move(-1)};startButton=el("button","",bar);startButton.onclick=function(){if(playing)stop("Paused.");else play(at)};el("button","Next",bar).onclick=function(){move(1)};said=el("p","",bar);said.setAttribute("role","status");paint("")
;["pointerdown","touchstart","keydown","wheel"].forEach(function(kind){document.addEventListener(kind,function(e){if(playing&&!bar.contains(e.target))stop("Paused.")},true)})}
// ratings given here: one entry each in this browser, sent by the app when it is next open online (lib/offline/ratings-rules.ts holds the same names and numbers; a test runs both)
var RATE="ulm-rating:",MOST=200,GRADES=["Again","Hard","Good","Easy"],painters=[],count=null,store=null;
try{localStorage.setItem("ulm-probe","1");localStorage.removeItem("ulm-probe");store=localStorage}catch(e){}
function waiting(owner){var out=[];for(var i=0;i<store.length;i++){var k=store.key(i);if(k&&k.indexOf(RATE)===0){try{var r=JSON.parse(store.getItem(k));if(r&&r.v===1&&r.owner===owner)out.push(r)}catch(e){}}}return out}
function newId(){var b=crypto.getRandomValues(new Uint8Array(16)),h="";b[6]=b[6]&15|64;b[8]=b[8]&63|128;for(var i=0;i<16;i++){h+=(b[i]+256).toString(16).slice(1);if(i===3||i===5||i===7||i===9)h+="-"}return h}
function repaint(owner){var n=waiting(owner).length;count.textContent=n?n+(n===1?" rating":" ratings")+" kept on this device, not saved yet.":"";painters.forEach(function(f){f()})}
function rate(p,k,d){var box=el("div","",d),opened=0,problem="";
d.addEventListener("toggle",function(){if(d.open&&!opened)opened=Date.now()});
function press(grade){problem="";var all=waiting(p.owner);
// one waiting rating a card: another tab may just have kept one
if(!all.some(function(r){return r.card===k.id})){if(all.length>=MOST)problem="This browser holds "+MOST+" ratings already. Go online to save them first.";else try{var id=newId();store.setItem(RATE+id,JSON.stringify({v:1,id:id,card:k.id,rating:grade,at:Date.now(),elapsed:opened?Math.min(600000,Date.now()-opened):0,owner:p.owner,downloadedAt:p.madeAt}))}catch(e){problem="This browser couldn't keep that rating, so it isn't saved."}}
repaint(p.owner)}
painters.push(function(){box.textContent="";var mine=waiting(p.owner).filter(function(r){return r.card===k.id})[0];
if(mine){el("p","Kept on this device as "+GRADES[mine.rating-1]+". Not saved yet.",box);return}
el("p","How did you do?",box);GRADES.forEach(function(name,i){el("button",name,box).onclick=function(){press(i+1)}});if(problem)el("p",problem,box).setAttribute("role","alert")})}
function entry(section,title,album,text){var d=el("details","",section);el("summary",title,d);el("small",album,d);listen(text,el("button","Read aloud or stop",d));queue.push({box:d,title:title,album:album,text:text});return d}
caches.match("/offline-pack.json",{cacheName:"ulm-offline"}).then(function(r){return r.json()}).then(function(p){
var ids=!!p.owner&&p.cards.some(function(k){return k.id}),saves=ids&&!!store;
note.textContent="Kept on "+new Date(p.madeAt).toLocaleString()+"."+(!p.cards.length?"":!ids?" This download is from before practice could be saved: practice here isn't saved. Download again in Settings when you have internet.":!store?" This browser can't keep ratings, so practice here isn't saved.":" A rating you give a card here is kept on this device and saved the next time you open ULM online, signed in; it counts for the day you practised. Signing out or clearing this browser's data loses the ratings not saved yet; one not saved within 30 days is dropped.");
var c=el("section");el("h2","Cards ("+p.cards.length+")",c);if(!p.cards.length)el("p","No cards were due when this was kept.",c);
if(saves){count=el("p","",c);count.id="waiting";count.setAttribute("role","status")}
p.cards.forEach(function(k){var d=el("details","",c);el("summary",k.prompt,d);el("p",k.answer,d);if(saves&&k.id)rate(p,k,d)});
// another tab kept one, or the app saved some
if(saves){repaint(p.owner);window.addEventListener("storage",function(){repaint(p.owner)})}
var t=el("section");el("h2","Stories ("+p.stories.length+")",t);if(!p.stories.length)el("p","No stories were kept.",t);
p.stories.forEach(function(s){var d=entry(t,s.title,s.book,s.title+". "+s.story);s.story.split(/\\n+/).forEach(function(x){el("p",x,d)})});
var q=p.podcasts||[],o=el("section");el("h2","Podcast parts ("+q.length+")",o);if(!q.length)el("p","No podcast parts were kept.",o);
q.forEach(function(s){var d=entry(o,s.title,s.book,s.title+". "+s.lines.map(function(l){return l.text}).join(" "));el("small"," Two invented hosts, written by your AI.",d);s.lines.forEach(function(l){el("p",l.who+": "+l.text,d)})});
var i=el("section");el("h2","Ideas ("+p.ideas.length+")",i);if(!p.ideas.length)el("p","No ideas were kept.",i);
p.ideas.forEach(function(x){var d=entry(i,x.title,x.book,[x.title,x.why,x.action].filter(Boolean).join(". "));if(x.why){el("h3","Why it works",d);el("p",x.why,d)}if(x.action){el("h3","Try this",d);el("p",x.action,d)}});
controls()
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
          "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src blob:; frame-ancestors 'none'; base-uri 'none'",
        },
      });
    }),
  );
});
