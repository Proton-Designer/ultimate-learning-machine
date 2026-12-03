// A note nobody waits for (an idea swiped past, a page opened): a keepalive POST whose failure is deliberately said to nobody. text/plain keeps it a
// "simple" request, like navigator.sendBeacon. Never use this for anything a person believes was saved.
export function sendQuietly(path: string, payload: unknown): void {
  try {
    void fetch(path, { method: "POST", body: JSON.stringify(payload), keepalive: true, headers: { "content-type": "text/plain;charset=UTF-8" } }).catch(() => {});
  } catch {
    // a browser that refuses the call loses the note, nothing else
  }
}
