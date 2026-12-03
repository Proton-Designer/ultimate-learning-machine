import type { OfflinePack } from "./pack";

// The browser's side of "Use without internet". The names are also in public/sw.js.
export const CACHE = "ulm-offline";
export const PACK_KEY = "/offline-pack.json";

export function offlineSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "caches" in window;
}

export async function savePack(pack: OfflinePack): Promise<void> {
  // the worker first: a pack nothing can show would be a false "ready"
  await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const cache = await caches.open(CACHE);
  await cache.put(PACK_KEY, new Response(JSON.stringify(pack), { headers: { "content-type": "application/json" } }));
}

export async function readPack(): Promise<OfflinePack | null> {
  if (!offlineSupported()) return null;
  const hit = await caches.match(PACK_KEY, { cacheName: CACHE });
  return hit ? ((await hit.json()) as OfflinePack) : null;
}

/** Removes everything kept for use without internet. Never throws: signing out must always work. */
export async function removePack(): Promise<boolean> {
  try {
    if (offlineSupported()) await caches.delete(CACHE);
    return true;
  } catch {
    return false;
  }
}

/** Removes a pack that is not this person's; one that can't be read is removed too. */
export async function keepOnlyOwn(userId: string): Promise<void> {
  try {
    const pack = await readPack();
    if (pack && pack.owner !== userId) await removePack();
  } catch {
    await removePack();
  }
}
