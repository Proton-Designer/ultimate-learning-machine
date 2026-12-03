"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { endAllMyConnections, endMyConnection } from "@/app/(app)/settings/connection-actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS, type SaveProblem } from "@/lib/client/run-save";

/** A connection as the screen shows it: the words (dates included) are made on the server, in the person's time zone. */
export interface ConnectionItem {
  id: string;
  appName: string;
  host: string | null;
  permissions: string[];
  createdText: string;
  lastUsedText: string;
  /** Its access has run out but the app can renew it: said, so the person knows it is still a way in. */
  dormant: boolean;
}

export type ConnectionsInitial = { ok: true; connections: ConnectionItem[] } | { ok: false };

type Message = { kind: "ok" | "problem"; text: string };
type Asking = { kind: "one"; id: string } | { kind: "all" } | null;
const NOT_CONFIRMED = "That didn't go through, so the app may still be connected. Try again.";

/**
 * Settings > Connected AI apps. Lists every live connection of the signed-in person (name, website, what it may do in plain words, when it
 * was made and last used) and lets them end one or all. Ending is a two-step: the first press only asks ("End Claude's access?"), the
 * second does it. Nothing is said to have worked unless the server said so: a failure or a call that never answered keeps the connection on
 * the screen and says "may still be connected". Ending is safe to repeat, which is what the person does after that message.
 */
export function ConnectedApps({
  initial,
  connectorOn,
  passwordNotice = false,
  sessionsNotice = false,
}: {
  initial: ConnectionsInitial;
  connectorOn: boolean;
  passwordNotice?: boolean;
  sessionsNotice?: boolean;
}) {
  const [items, setItems] = useState<ConnectionItem[]>(initial.ok ? initial.connections : []);
  const [asking, setAsking] = useState<Asking>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function run(target: { kind: "one"; item: ConnectionItem } | { kind: "all" }) {
    setBusy(true);
    setMessage(null);
    setProblem(null);
    const outcome = await runSave(() => (target.kind === "all" ? endAllMyConnections() : endMyConnection(target.item.id)), {
      timeoutMs: SLOW_SAVE_TIMEOUT_MS,
      failedMessage: NOT_CONFIRMED,
      messages: { timeout: NOT_CONFIRMED, unreachable: NOT_CONFIRMED },
    });
    setBusy(false);
    setAsking(null);
    if (!outcome.ok) {
      setProblem({ failure: outcome.failure, message: outcome.message });
      return;
    }
    const r = outcome.value;
    if (target.kind === "all") {
      if (r.ok) setItems([]);
      setMessage({ kind: r.ok ? "ok" : "problem", text: r.message });
      return;
    }
    // it leaves the screen only when the server says the whole ending worked: otherwise there must still be something to press again
    if (r.ok) setItems((all) => all.filter((x) => x.id !== target.item.id));
    setMessage({ kind: r.ok ? "ok" : "problem", text: r.ok ? `${target.item.appName}: ${r.message}` : r.message });
  }

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="connected-apps">
      {passwordNotice ? (
        <p role="alert" data-testid="connections-password-notice" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          Your password was changed, but we couldn&apos;t end your connected AI apps. End them below to be safe.
        </p>
      ) : null}
      {sessionsNotice ? (
        <p role="alert" data-testid="sessions-password-notice" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          Your password was changed, but we couldn&apos;t sign out your other devices, so one of them may still be signed in. To try again, ask for a new reset link and set your password once more.
        </p>
      ) : null}
      <p className="text-sm text-muted-foreground">
        AI apps you have let into your ULM account (for example by pasting your ULM address into Claude). You can end any of them here, at any time.
      </p>
      {!connectorOn ? (
        <p data-testid="connector-off" className="rounded-md border border-border/60 p-3 text-sm">
          The connector is switched off on this server, so no AI app can use your account right now and none can connect.
          {items.length > 0 ? " The ones below are kept on record; you can still end them." : ""}
        </p>
      ) : null}

      {!initial.ok ? (
        <p role="alert" data-testid="connections-load-failed" className="text-sm text-destructive">
          We couldn&apos;t load your connected AI apps. Reload the page to try again.
        </p>
      ) : items.length === 0 ? (
        <p data-testid="connections-none" className="text-sm">
          No AI apps are connected to your account.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Connected AI apps">
          {items.map((item) => (
            <li key={item.id} data-testid="connection" className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 p-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium" data-testid="connection-name">
                  {item.appName}
                </p>
                {item.host ? (
                  <p className="break-words text-xs text-muted-foreground" data-testid="connection-host">
                    From {item.host}
                  </p>
                ) : null}
              </div>
              <div>
                <p className="text-xs font-medium">It can:</p>
                <ul className="list-disc pl-5 text-xs text-muted-foreground">
                  {item.permissions.map((p) => (
                    <li key={p} className="break-words">
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-xs text-muted-foreground" data-testid="connection-when">
                {item.createdText} · {item.lastUsedText}
              </p>
              {item.dormant ? (
                <p className="text-xs" data-testid="connection-dormant">
                  Not used for a while: its access has run out, but the app can still renew it. End it if you no longer want it.
                </p>
              ) : null}
              {asking?.kind === "one" && asking.id === item.id ? (
                <div role="group" aria-label={`End ${item.appName}?`} className="flex flex-col gap-2 rounded-md bg-muted/50 p-3">
                  <p className="text-sm">
                    End {item.appName}&apos;s access? It stops working at once, and it can only come back if you connect it again.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="destructive" disabled={busy} onClick={() => void run({ kind: "one", item })}>
                      {busy ? "Ending…" : "Yes, end it"}
                    </Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(null)}>
                      Keep it
                    </Button>
                  </div>
                </div>
              ) : (
                <div>
                  <Button type="button" variant="outline" disabled={busy} aria-label={`End access for ${item.appName}`} onClick={() => setAsking({ kind: "one", id: item.id })}>
                    End access
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {items.length > 0 ? (
        asking?.kind === "all" ? (
          <div role="group" aria-label="End all connections?" className="flex flex-col gap-2 rounded-md bg-muted/50 p-3">
            <p className="text-sm">End all {items.length} connections? Every app stops working at once, and each can only come back if you connect it again.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="destructive" disabled={busy} onClick={() => void run({ kind: "all" })}>
                {busy ? "Ending…" : "Yes, end all"}
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setAsking(null)}>
                Keep them
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => setAsking({ kind: "all" })}>
              End all connections
            </Button>
          </div>
        )
      ) : null}

      {message ? (
        <p role={message.kind === "ok" ? "status" : "alert"} data-testid="connections-message" className={message.kind === "ok" ? "text-sm" : "text-sm text-destructive"}>
          {message.text}
        </p>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} className="text-sm" /> : null}
    </div>
  );
}
