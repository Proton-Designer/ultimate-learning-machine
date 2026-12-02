// ULM service worker: shows a push notification and opens the page it points to. Nothing is cached and nothing is fetched.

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
