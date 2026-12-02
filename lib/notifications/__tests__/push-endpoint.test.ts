import { describe, expect, it } from "vitest";
import { checkPushSubscription, isAllowedPushEndpoint, MAX_ENDPOINT_LENGTH } from "../push-endpoint";

const KEY = "B".repeat(87);
const AUTH = "a".repeat(22);
const good = { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: KEY, auth: AUTH } };

describe("isAllowedPushEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc123",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
    "https://web.push.apple.com/QGxyz",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("allows a real push service address: %s", (u) => expect(isAllowedPushEndpoint(u)).toBe(true));

  it.each([
    ["http (not https)", "http://fcm.googleapis.com/fcm/send/abc"],
    ["localhost", "https://localhost/push"],
    ["loopback number", "https://127.0.0.1/push"],
    ["loopback v6", "https://[::1]/push"],
    ["private 10.x", "https://10.0.0.5/push"],
    ["private 192.168.x", "https://192.168.1.10/push"],
    ["cloud metadata address", "https://169.254.169.254/latest/meta-data"],
    ["a public number (a push service is a name)", "https://8.8.8.8/push"],
    ["decimal spelling of 127.0.0.1", "https://2130706433/push"],
    ["username and password", "https://user:pw@fcm.googleapis.com/x"],
    ["an odd port", "https://fcm.googleapis.com:8443/x"],
    ["no dot in the name", "https://intranet/push"],
    [".internal name", "https://push.corp.internal/x"],
    [".local name", "https://printer.local/x"],
    [".localhost name", "https://app.localhost/x"],
    ["not a URL", "not a url"],
    ["an empty string", ""],
    ["a file link", "file:///etc/passwd"],
    ["javascript", "javascript:alert(1)"],
  ])("refuses %s", (_n, u) => expect(isAllowedPushEndpoint(u)).toBe(false));

  it("refuses an address that is too long, and anything that is not a string", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/" + "a".repeat(MAX_ENDPOINT_LENGTH))).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/" + "a".repeat(MAX_ENDPOINT_LENGTH - 30))).toBe(true); // positive control for the limit
    for (const v of [null, undefined, 42, {}, ["https://fcm.googleapis.com/x"]]) expect(isAllowedPushEndpoint(v)).toBe(false);
  });
});

describe("checkPushSubscription", () => {
  it("takes a good subscription and returns only the three fields", () => {
    const r = checkPushSubscription({ ...good, expirationTime: null, extra: "x", keys: { ...good.keys, more: "y" } });
    expect(r).toEqual({ ok: true, subscription: { endpoint: good.endpoint, p256dh: KEY, auth: AUTH } });
  });
  it.each([
    ["no endpoint", { keys: good.keys }],
    ["a private endpoint", { ...good, endpoint: "https://10.0.0.1/x" }],
    ["no keys", { endpoint: good.endpoint }],
    ["keys not an object", { endpoint: good.endpoint, keys: "abc" }],
    ["p256dh missing", { ...good, keys: { auth: AUTH } }],
    ["auth missing", { ...good, keys: { p256dh: KEY } }],
    ["p256dh too short", { ...good, keys: { p256dh: "B".repeat(10), auth: AUTH } }],
    ["p256dh too long", { ...good, keys: { p256dh: "B".repeat(129), auth: AUTH } }],
    ["auth too long", { ...good, keys: { p256dh: KEY, auth: "a".repeat(65) } }],
    ["p256dh with a space", { ...good, keys: { p256dh: "B".repeat(86) + " ", auth: AUTH } }],
    ["auth with a slash", { ...good, keys: { p256dh: KEY, auth: "a".repeat(21) + "/" } }],
    ["keys that are numbers", { ...good, keys: { p256dh: 1, auth: 2 } }],
  ])("refuses %s", (_n, input) => expect(checkPushSubscription(input).ok).toBe(false));
  it.each([null, undefined, "x", 5, [], [good]])("refuses a non-object: %j", (v) => expect(checkPushSubscription(v).ok).toBe(false));
});
