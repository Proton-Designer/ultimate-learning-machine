/**
 * Turning push notifications on and off for THIS browser. Never throws: every failure comes back as a plain message.
 * The server gets only the subscription the browser made (through `save`), and only the address on the way out (through `remove`).
 */
export type PushOutcome = { ok: true } | { ok: false; message: string };
type ServerResult = { ok: true } | { ok: false; message: string };

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && typeof Notification !== "undefined";
}

/** Whether this browser already has a push subscription (so the switch starts in the right place). */
export async function hasThisDeviceSubscription(): Promise<boolean> {
  if (!pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    return !!(reg && (await reg.pushManager.getSubscription()));
  } catch {
    return false;
  }
}

export async function enablePush(publicKey: string, save: (subscription: unknown) => Promise<ServerResult>): Promise<PushOutcome> {
  if (!pushSupported()) return { ok: false, message: "This browser can't show notifications." };
  if (!publicKey) return { ok: false, message: "Notifications aren't set up on this app yet." };
  try {
    const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") {
      return { ok: false, message: permission === "denied" ? "Notifications are blocked for this site. Allow them in your browser settings, then try again." : "Notifications weren't allowed." };
    }
    const registration = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    const subscription = existing ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
    const saved = await save(subscription.toJSON());
    if (!saved.ok) {
      if (!existing) await subscription.unsubscribe().catch(() => {}); // not saved on the server: do not leave a half-on browser
      return { ok: false, message: saved.message };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "Couldn't turn notifications on. Try again." };
  }
}

export async function disablePush(remove: (endpoint: string) => Promise<ServerResult>): Promise<PushOutcome> {
  try {
    const reg = pushSupported() ? await navigator.serviceWorker.getRegistration("/sw.js") : undefined;
    const subscription = reg ? await reg.pushManager.getSubscription() : null;
    if (!subscription) return { ok: true };
    const removed = await remove(subscription.endpoint); // the server first: if that fails the device keeps working as it was
    if (!removed.ok) return { ok: false, message: removed.message };
    await subscription.unsubscribe().catch(() => {});
    return { ok: true };
  } catch {
    return { ok: false, message: "Couldn't turn notifications off. Try again." };
  }
}

/**
 * Called when a person signs out: this browser stops receiving THEIR notifications, so the next person on it can turn theirs on and the
 * first person gets nothing more here. The server row goes first (it needs the session, which is still there); the browser's own
 * subscription is dropped whatever the server said (a row left behind then points at a dead address and is removed on the next push).
 * Never throws and never waits longer than `timeoutMs`: signing out must always go on.
 */
export async function forgetDeviceOnSignOut(remove: (endpoint: string) => Promise<ServerResult>, timeoutMs = 3000): Promise<void> {
  const work = (async () => {
    const reg = pushSupported() ? await navigator.serviceWorker.getRegistration("/sw.js") : undefined;
    const subscription = reg ? await reg.pushManager.getSubscription() : null;
    if (!subscription) return;
    try {
      await remove(subscription.endpoint);
    } catch {
      // the server could not be told: the browser still lets go below
    }
    await subscription.unsubscribe().catch(() => {});
  })().catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([work, limit]);
  clearTimeout(timer);
}
