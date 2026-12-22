self.oninstall = () => self.skipWaiting();
self.onactivate = (e) => e.waitUntil(clients.claim());
self.onfetch = (e) => {
  const r = e.request,
    url = new URL(r.url);
  if (
    url.origin !== location.origin ||
    !url.href.startsWith(self.registration.scope) ||
    r.method !== "GET"
  )
    return;
  e.respondWith(
    (async () => {
      const kind = url.pathname.match(/\/office\/soffice\.(wasm|data)$/)?.[1];
      const resp = await fetch(kind ? new URL(kind + ".bin", url) : r);
      const headers = new Headers(resp.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      headers.delete("content-encoding");
      headers.delete("content-length");
      if (kind)
        headers.set(
          "content-type",
          kind === "wasm" ? "application/wasm" : "application/octet-stream",
        );
      return new Response(
        kind && resp.ok
          ? resp.body.pipeThrough(new DecompressionStream("gzip"))
          : resp.body,
        { status: resp.status, headers },
      );
    })(),
  );
};
