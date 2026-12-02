// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { disablePush, enablePush, hasThisDeviceSubscription, pushSupported } from "../push-subscribe";

const KEY = "B".repeat(87);
const subJson = { endpoint: "https://a.push.example.net/send/1", keys: { p256dh: "P".repeat(87), auth: "a".repeat(22) } };
const unsubscribe = vi.fn(async () => true);
const makeSub = () => ({ endpoint: subJson.endpoint, toJSON: () => subJson, unsubscribe });
const pm = { getSubscription: vi.fn(), subscribe: vi.fn() };
const register = vi.fn();
const getRegistration = vi.fn();
const requestPermission = vi.fn();

function installBrowser(permission: NotificationPermission = "default") {
  vi.stubGlobal("Notification", Object.assign(vi.fn(), { permission, requestPermission }));
  vi.stubGlobal("PushManager", class {});
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register, ready: Promise.resolve({}), getRegistration } });
}
beforeEach(() => {
  [unsubscribe, pm.getSubscription, pm.subscribe, register, getRegistration, requestPermission].forEach((m) => m.mockReset());
  unsubscribe.mockResolvedValue(true);
  pm.getSubscription.mockResolvedValue(null);
  pm.subscribe.mockImplementation(async () => makeSub());
  register.mockResolvedValue({ pushManager: pm });
  getRegistration.mockResolvedValue({ pushManager: pm });
  requestPermission.mockResolvedValue("granted");
  installBrowser();
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("enablePush", () => {
  it("asks permission, registers the worker, subscribes with the public key and gives the server the subscription", async () => {
    const save = vi.fn(async () => ({ ok: true as const }));
    expect(await enablePush(KEY, save)).toEqual({ ok: true });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith("/sw.js");
    expect(pm.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) }));
    expect(save).toHaveBeenCalledWith(subJson);
  });
  it("permission refused or blocked: says so, registers nothing, saves nothing", async () => {
    const save = vi.fn();
    requestPermission.mockResolvedValue("denied");
    expect(await enablePush(KEY, save)).toMatchObject({ ok: false, message: expect.stringContaining("blocked") });
    requestPermission.mockResolvedValue("default");
    expect(await enablePush(KEY, save)).toMatchObject({ ok: false, message: expect.stringContaining("weren't allowed") });
    expect(register).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it("already granted: does not ask again", async () => {
    installBrowser("granted");
    await enablePush(KEY, async () => ({ ok: true }));
    expect(requestPermission).not.toHaveBeenCalled();
  });
  it("the server refuses: the new browser subscription is undone, so nothing is half on, and the server's message is shown", async () => {
    const r = await enablePush(KEY, async () => ({ ok: false, message: "Notifications are already on for 10 devices." }));
    expect(r).toEqual({ ok: false, message: "Notifications are already on for 10 devices." });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
  it("the server refuses but the browser already had a subscription: it is kept", async () => {
    pm.getSubscription.mockResolvedValue(makeSub());
    await enablePush(KEY, async () => ({ ok: false, message: "no" }));
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(pm.subscribe).not.toHaveBeenCalled();
  });
  it("a browser without push, no public key, or a throw anywhere: a plain message, never a throw", async () => {
    expect(await enablePush("", vi.fn())).toMatchObject({ ok: false });
    register.mockRejectedValue(new Error("SecurityError: internal detail"));
    const r = await enablePush(KEY, vi.fn());
    expect(r).toEqual({ ok: false, message: "Couldn't turn notifications on. Try again." });
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "serviceWorker");
    expect(pushSupported()).toBe(false);
    expect(await enablePush(KEY, vi.fn())).toMatchObject({ ok: false, message: expect.stringContaining("can't show") });
  });
});

describe("disablePush", () => {
  it("tells the server the address first, then unsubscribes the browser", async () => {
    pm.getSubscription.mockResolvedValue(makeSub());
    const order: string[] = [];
    unsubscribe.mockImplementation(async () => (order.push("browser"), true));
    const remove = vi.fn(async (e: string) => (order.push("server:" + e), { ok: true as const }));
    expect(await disablePush(remove)).toEqual({ ok: true });
    expect(order).toEqual(["server:" + subJson.endpoint, "browser"]);
  });
  it("the server fails: the browser keeps its subscription and the message is shown", async () => {
    pm.getSubscription.mockResolvedValue(makeSub());
    expect(await disablePush(async () => ({ ok: false, message: "Couldn't change notifications. Try again." }))).toEqual({ ok: false, message: "Couldn't change notifications. Try again." });
    expect(unsubscribe).not.toHaveBeenCalled();
  });
  it("nothing subscribed here: fine, nothing called", async () => {
    const remove = vi.fn();
    expect(await disablePush(remove)).toEqual({ ok: true });
    expect(remove).not.toHaveBeenCalled();
  });
  it("a throw becomes a plain message", async () => {
    pm.getSubscription.mockRejectedValue(new Error("x"));
    expect(await disablePush(vi.fn())).toEqual({ ok: false, message: "Couldn't turn notifications off. Try again." });
  });
});

describe("hasThisDeviceSubscription", () => {
  it("is true only when this browser has a subscription", async () => {
    expect(await hasThisDeviceSubscription()).toBe(false);
    pm.getSubscription.mockResolvedValue(makeSub());
    expect(await hasThisDeviceSubscription()).toBe(true);
    getRegistration.mockRejectedValue(new Error("x"));
    expect(await hasThisDeviceSubscription()).toBe(false);
  });
});
