// No caching or replay of private journeys, forms or reservation submissions.
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.mode !== "navigate" || req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  event.respondWith(fetch(req).catch(() => new Response(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><main><h1>You are offline</h1><p>Connect to the internet and refresh to check your booking status.</p></main></html>',
    {status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}})));
});
