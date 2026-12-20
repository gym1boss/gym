/* Зал: кэш оболочки. Страница всегда берётся из сети (свежая версия),
   а если сеть недоступна или медленная (>3 с), открывается из кэша. */
const C = "gym-v5";
const PRE = [
  "./",
  "./gym.html",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icon-192.png",
  "./icon-512.png",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.3/dist/umd/supabase.js"
];

/* Ответ после редиректа нельзя отдавать на навигацию, пересобираем его. */
async function clean(res) {
  if (!res || !res.redirected) return res;
  const body = await res.blob();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(C)
      .then(c => Promise.allSettled(PRE.map(async u => {
        const res = await fetch(u, { cache: "reload" });
        if (res && res.ok) await c.put(u, await clean(res));
      })))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET") return;
  let u;
  try { u = new URL(r.url); } catch (err) { return; }
  const same = u.origin === location.origin;
  const cdn = u.hostname === "cdn.jsdelivr.net";
  if (!same && !cdn) return;                      // api.supabase.co: всегда в сеть

  if (r.mode === "navigate") {                    // страница: сеть, потом кэш
    e.respondWith((async () => {
      /* Кэшируем ответ в любом случае, даже если он пришёл позже таймаута. */
      const net = fetch(r).then(async res => {
        if (res && res.ok) {
          const copy = await clean(res.clone());
          caches.open(C).then(c => c.put("./gym.html", copy)).catch(() => {});
        }
        return res;
      });
      net.catch(() => {});
      try {
        const res = await Promise.race([
          net,
          new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 3000))
        ]);
        if (res && res.ok) return await clean(res);
      } catch (err) { /* офлайн или медленно */ }
      return (await caches.match(r)) || (await caches.match("./gym.html")) || Response.error();
    })());
    return;
  }

  e.respondWith((async () => {                    // остальное: кэш, потом сеть
    const hit = await caches.match(r);
    const net = fetch(r).then(async res => {
      if (res && res.ok) {
        const copy = await clean(res.clone());
        caches.open(C).then(c => c.put(r, copy)).catch(() => {});
      }
      return res;
    }).catch(() => null);
    if (hit) { net.catch(() => {}); return hit; }
    const res = await net;
    return res || Response.error();
  })());
});
