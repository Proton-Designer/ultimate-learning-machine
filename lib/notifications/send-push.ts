import "server-only";
import dns from "node:dns";
import https from "node:https";
import type net from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isBlockedAddress } from "@/lib/reader/import/url";
import { isAppPath } from "./app-path";
import { isAllowedPushEndpoint } from "./push-endpoint";
import { getVapidConfig, type VapidConfig } from "./vapid";

/** What a person sees: a short title, a short sentence and a page of THIS app. Never book text. */
export interface PushMessage {
  title: string;
  body: string;
  /** A path inside this app, e.g. "/review". */
  url: string;
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Sends one message to one device. Throws an error with `statusCode` when the push service answers with an error. */
export type PushSender = (target: PushTarget, payload: string, vapid: VapidConfig) => Promise<void>;

export interface SendPushResult {
  /** False when the keys are not set up: nothing was read and nothing was sent. */
  configured: boolean;
  total: number;
  delivered: number;
  /** Subscriptions removed because the push service said they are gone (404/410) or their address is not allowed. */
  removed: number;
}

/** An https agent whose name lookup refuses private and local addresses, so the address checked is the address connected to. */
function guardedAgent(): https.Agent {
  const lookup: net.LookupFunction = (hostname, options, cb) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return cb(err, "", 4);
      const list = Array.isArray(addrs) ? addrs : [];
      if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
        return cb(Object.assign(new Error("blocked address"), { code: "EBLOCKED" }) as NodeJS.ErrnoException, "", 4);
      }
      if (options.all) return (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
  return new https.Agent({ lookup } as https.AgentOptions);
}

/** The real sender (the `web-push` package). Tests pass their own; nothing in the tests reaches a push service. */
export const webPushSender: PushSender = async (target, payload, vapid) => {
  const webpush = (await import("web-push")).default;
  await webpush.sendNotification(target, payload, {
    vapidDetails: { subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    TTL: 60 * 60 * 12,
    timeout: 10_000,
    agent: guardedAgent(),
  });
};

function statusOf(err: unknown): number | null {
  const s = typeof err === "object" && err !== null ? (err as { statusCode?: unknown }).statusCode : null;
  return typeof s === "number" ? s : null;
}

/** One send to one device may take this long; after that it counts as failed and the next device is not held up behind it. */
export const SEND_TIMEOUT_MS = 10_000;

export interface SendPushDeps {
  sender?: PushSender;
  vapid?: VapidConfig | null;
  /** Milliseconds before a send that never answers is given up on (default SEND_TIMEOUT_MS). Tests pass a small one. */
  sendTimeoutMs?: number;
}

/** Runs `work` but gives up after `ms` (the work itself is not cancelled; its late answer is ignored). */
async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("the push service did not answer in time"), { statusCode: 0 })), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
    work.catch(() => {}); // a late failure of an abandoned send is not an unhandled rejection
  }
}

/**
 * Sends `message` to every device `userId` has turned notifications on for. Only that person's rows are read or removed (explicit user_id
 * filters on every query). If the keys are not set up, nothing is read or sent. The address is checked again before each send; a device the
 * push service reports as gone (404/410) is removed; any other failure leaves the device for next time and never stops the others.
 */
export async function sendPushToUser(supabase: SupabaseClient, userId: string, message: PushMessage, deps: SendPushDeps = {}): Promise<SendPushResult> {
  const vapid = deps.vapid === undefined ? getVapidConfig() : deps.vapid;
  if (!vapid) return { configured: false, total: 0, delivered: 0, removed: 0 };
  if (!isAppPath(message.url)) throw new Error("A notification link must be a path inside the app.");
  const sender = deps.sender ?? webPushSender;

  const { data, error } = await supabase.from("push_subscriptions").select("endpoint, p256dh, auth_key").eq("user_id", userId);
  if (error) throw error;
  const subs = (data ?? []) as { endpoint: string; p256dh: string; auth_key: string }[];

  const payload = JSON.stringify({ title: message.title, body: message.body, url: message.url });
  const timeoutMs = deps.sendTimeoutMs ?? SEND_TIMEOUT_MS;
  let delivered = 0;
  let removed = 0;
  const remove = async (endpoint: string) => {
    const { error: delError } = await supabase.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
    if (!delError) removed++;
  };
  // All of a person's devices are sent to at the same time (at most 10), so one slow push service holds up this person by one timeout, not by ten.
  await Promise.all(
    subs.map(async (sub) => {
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        await remove(sub.endpoint); // never sent to: a stored address that is not a real https push address is dropped
        return;
      }
      try {
        await withTimeout(Promise.resolve(sender({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } }, payload, vapid)), timeoutMs);
        delivered++;
      } catch (err) {
        const status = statusOf(err);
        if (status === 404 || status === 410) await remove(sub.endpoint);
      }
    }),
  );
  return { configured: true, total: subs.length, delivered, removed };
}
