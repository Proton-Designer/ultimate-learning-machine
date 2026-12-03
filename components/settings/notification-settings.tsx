"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { getNotificationState, removePushSubscription, savePushSubscription } from "@/app/(app)/settings/notification-actions";
import { Switch } from "@/components/ui/switch";
import { runSave, type SaveFailure, type SaveProblem } from "@/lib/client/run-save";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { disablePush, enablePush, hasThisDeviceSubscription, pushSupported } from "@/lib/pwa/push-subscribe";
import type { NotificationState } from "@/lib/notifications/subscriptions";

const noopSubscribe = () => () => {};
const serverSnapshot = (): boolean | null => null;

/**
 * Settings > Notifications: a switch for THIS device. "Book is ready" and "cards are due" messages carry no book text. When the app has no
 * push keys the screen says so and offers nothing. The switch moves only after the server has said yes.
 */
export function NotificationSettings({ initial }: { initial: NotificationState }) {
  const [state, setState] = useState(initial);
  const [thisDevice, setThisDevice] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [pending, startTransition] = useTransition();
  // Whether this browser can show notifications is only known in the browser. On the server, and in the browser's first (hydrating) render, the
  // answer is "not known yet" (null), so both render the same thing; the real answer arrives right after. (Reading pushSupported() while
  // rendering gave a different page on the server than in the browser.)
  const supported = useSyncExternalStore(noopSubscribe, pushSupported, serverSnapshot);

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
  if (supported === null) return <div data-testid="notifications-checking" className="min-h-12" aria-hidden="true" />;
  if (!supported) {
    return (
      <p role="status" data-testid="notifications-unsupported" className="text-sm text-muted-foreground">
        This browser can&apos;t show notifications.
      </p>
    );
  }

  function toggle(next: boolean) {
    setProblem(null);
    startTransition(async () => {
      // Only the calls to the server are watched (a person may take as long as they like over the browser's permission question).
      // Saving the same device again, or removing one already gone, is safe to repeat after "may not have been saved".
      const seen: { failure: SaveFailure | null } = { failure: null };
      const settle = async <T extends { ok: boolean; message?: string }>(run: () => Promise<T>): Promise<{ ok: false; message: string } | T> => {
        const outcome = await runSave(run);
        if (outcome.ok) return outcome.value;
        seen.failure = outcome.failure;
        return { ok: false, message: outcome.message };
      };
      const result = next
        ? await enablePush(state.publicKey ?? "", (subscription) => settle(() => savePushSubscription(subscription)))
        : await disablePush((endpoint) => settle(() => removePushSubscription(endpoint)));
      if (!result.ok) {
        setProblem({ failure: seen.failure ?? "failed", message: result.message });
        return;
      }
      setThisDevice(next);
      // the switch is right either way; if the count cannot be read in time it catches up on the next visit
      const fresh = await runSave(() => getNotificationState());
      if (fresh.ok) setState(fresh.value);
    });
  }

  return (
    <div className="flex flex-col gap-2" data-testid="notification-settings">
      <p className="text-xs text-muted-foreground">Get a message when a book is ready, and when cards or check-ins are due (at most one a day, and none when nothing is due). Messages never include book text or what you wrote.</p>
      <label className="flex items-center justify-between gap-3 max-sm:min-h-11">
        <span className="text-sm">Notifications on this device</span>
        <Switch checked={thisDevice === true} disabled={pending || thisDevice === null} onCheckedChange={toggle} aria-label="Notifications on this device" />
      </label>
      <p className="text-xs text-muted-foreground" data-testid="notification-device-count">
        {state.deviceCount === 0 ? "Notifications are off on all your devices." : `Notifications are on for ${state.deviceCount} ${state.deviceCount === 1 ? "device" : "devices"}.`}
      </p>
      {problem ? <SaveProblemNotice problem={problem} className="text-sm" /> : null}
    </div>
  );
}
