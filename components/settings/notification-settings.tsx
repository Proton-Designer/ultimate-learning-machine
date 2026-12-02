"use client";

import { useEffect, useState, useTransition } from "react";
import { getNotificationState, removePushSubscription, savePushSubscription } from "@/app/(app)/settings/notification-actions";
import { Switch } from "@/components/ui/switch";
import { disablePush, enablePush, hasThisDeviceSubscription, pushSupported } from "@/lib/pwa/push-subscribe";
import type { NotificationState } from "@/lib/notifications/subscriptions";

/**
 * Settings > Notifications: a switch for THIS device. "Book is ready" and "cards are due" messages carry no book text. When the app has no
 * push keys the screen says so and offers nothing. The switch moves only after the server has said yes.
 */
export function NotificationSettings({ initial }: { initial: NotificationState }) {
  const [state, setState] = useState(initial);
  const [thisDevice, setThisDevice] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const supported = pushSupported();

  useEffect(() => {
    let cancelled = false;
    void hasThisDeviceSubscription().then((on) => {
      if (!cancelled) setThisDevice(on);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!state.configured) {
    return (
      <p role="status" data-testid="notifications-not-set-up" className="text-sm text-muted-foreground">
        Notifications aren&apos;t set up on this app yet, so nothing will be sent.
      </p>
    );
  }
  if (!supported) {
    return (
      <p role="status" data-testid="notifications-unsupported" className="text-sm text-muted-foreground">
        This browser can&apos;t show notifications.
      </p>
    );
  }

  function toggle(next: boolean) {
    setMessage(null);
    startTransition(async () => {
      const result = next ? await enablePush(state.publicKey ?? "", savePushSubscription) : await disablePush(removePushSubscription);
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      setThisDevice(next);
      try {
        setState(await getNotificationState());
      } catch {
        // the switch is right; the device count will catch up on the next visit
      }
    });
  }

  return (
    <div className="flex flex-col gap-2" data-testid="notification-settings">
      <p className="text-xs text-muted-foreground">Get a message when a book is ready, and when cards are due (at most one a day, and none when nothing is due). Messages never include book text.</p>
      <label className="flex items-center justify-between gap-3">
        <span className="text-sm">Notifications on this device</span>
        <Switch checked={thisDevice === true} disabled={pending || thisDevice === null} onCheckedChange={toggle} aria-label="Notifications on this device" />
      </label>
      <p className="text-xs text-muted-foreground" data-testid="notification-device-count">
        {state.deviceCount === 0 ? "Notifications are off on all your devices." : `Notifications are on for ${state.deviceCount} ${state.deviceCount === 1 ? "device" : "devices"}.`}
      </p>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}
