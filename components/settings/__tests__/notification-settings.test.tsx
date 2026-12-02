import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const getState = vi.fn();
const save = vi.fn();
const remove = vi.fn();
vi.mock("@/app/(app)/settings/notification-actions", () => ({ getNotificationState: () => getState(), savePushSubscription: (s: unknown) => save(s), removePushSubscription: (e: string) => remove(e) }));
const enable = vi.fn();
const disable = vi.fn();
const hasDevice = vi.fn();
const supported = vi.fn();
vi.mock("@/lib/pwa/push-subscribe", () => ({
  enablePush: (k: string, s: unknown) => enable(k, s),
  disablePush: (r: unknown) => disable(r),
  hasThisDeviceSubscription: () => hasDevice(),
  pushSupported: () => supported(),
}));

import { NotificationSettings } from "../notification-settings";

const on = { configured: true, publicKey: "KEY", deviceCount: 0 };
beforeEach(() => {
  [getState, save, remove, enable, disable, hasDevice, supported].forEach((m) => m.mockReset());
  supported.mockReturnValue(true);
  hasDevice.mockResolvedValue(false);
  enable.mockResolvedValue({ ok: true });
  disable.mockResolvedValue({ ok: true });
});

describe("NotificationSettings", () => {
  it("keys not set up: says so and offers no switch", () => {
    render(<NotificationSettings initial={{ configured: false, publicKey: null, deviceCount: 0 }} />);
    expect(screen.getByTestId("notifications-not-set-up")).toHaveTextContent("aren't set up");
    expect(screen.queryByRole("switch")).toBeNull();
  });
  it("a browser that cannot show notifications: says so and offers no switch", () => {
    supported.mockReturnValue(false);
    render(<NotificationSettings initial={on} />);
    expect(screen.getByTestId("notifications-unsupported")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
  });
  it("starts off, then on if this browser is already subscribed", async () => {
    hasDevice.mockResolvedValue(true);
    render(<NotificationSettings initial={{ ...on, deviceCount: 1 }} />);
    await waitFor(() => expect(screen.getByRole("switch", { name: "Notifications on this device" })).toBeChecked());
    expect(screen.getByTestId("notification-device-count")).toHaveTextContent("on for 1 device.");
  });
  it("turning it on gives the public key and the save action to the browser code, then shows the new count", async () => {
    const user = userEvent.setup();
    getState.mockResolvedValue({ ...on, deviceCount: 1 });
    render(<NotificationSettings initial={on} />);
    const sw = await screen.findByRole("switch");
    await waitFor(() => expect(sw).toBeEnabled());
    await user.click(sw);
    await waitFor(() => expect(sw).toBeChecked());
    expect(enable).toHaveBeenCalledWith("KEY", expect.any(Function));
    expect(screen.getByTestId("notification-device-count")).toHaveTextContent("on for 1 device.");
  });
  it("a refusal shows its message and the switch stays off", async () => {
    const user = userEvent.setup();
    enable.mockResolvedValue({ ok: false, message: "Notifications are blocked for this site." });
    render(<NotificationSettings initial={on} />);
    const sw = await screen.findByRole("switch");
    await waitFor(() => expect(sw).toBeEnabled());
    await user.click(sw);
    expect(await screen.findByRole("alert")).toHaveTextContent("blocked");
    expect(sw).not.toBeChecked();
  });
  it("turning it off calls the off path and the switch moves only when that worked", async () => {
    const user = userEvent.setup();
    hasDevice.mockResolvedValue(true);
    getState.mockResolvedValue(on);
    disable.mockResolvedValueOnce({ ok: false, message: "Couldn't change notifications. Try again." });
    render(<NotificationSettings initial={{ ...on, deviceCount: 1 }} />);
    const sw = await screen.findByRole("switch");
    await waitFor(() => expect(sw).toBeChecked());
    await user.click(sw);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't change");
    expect(sw).toBeChecked(); // still on: the server did not confirm
    await user.click(sw);
    await waitFor(() => expect(sw).not.toBeChecked());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
