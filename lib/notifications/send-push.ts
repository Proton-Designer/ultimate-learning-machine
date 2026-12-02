import "server-only";
import dns from "node:dns";
import https from "node:https";
import type net from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isBlockedAddress } from "@/lib/reader/import/url";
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

export interface SendPushDeps {
  sender?: PushSender;
  vapid?: VapidConfig | null;
}

/**
 * Sends `message` to every device `userId` has turned notifications on for. Only that person's rows are read or removed (explicit user_id
 * filters on every query). If the keys are not set up, nothing is read or sent. The address is checked again before each send; a device the
 * push service reports as gone (404/410) is removed; any other failure leaves the device for next time and never stops the others.
 */
export async function sendPushToUser(supabase: SupabaseClient, userId: string, message: PushMessage, deps: SendPushDeps = {}): Promise<SendPushResult> {
  const vapid = deps.vapid === undefined ? getVapidConfig() : deps.vapid;
  if (!vapid) return { configured: false, total: 0, delivered: 0, removed: 0 };
  if (!message.url.startsWith("/") || message.url.startsWith("//")) throw new Error("A notification link must be a path inside the app.");
  const sender = deps.sender ?? webPushSender;

  const { data, error } = await supabase.from("push_subscriptions").select("endpoint, p256dh, auth_key").eq("user_id", userId);
  if (error) throw error;
  const subs = (data ?? []) as { endpoint: string; p256dh: string; auth_key: string }[];

  const payload = JSON.stringify({ title: message.title, body: message.body, url: message.url });
  let delivered = 0;
  let removed = 0;
  const remove = async (endpoint: string) => {
    const { error: delError } = await supabase.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
    if (!delError) removed++;
  };
  for (const sub of subs) {
    if (!isAllowedPushEndpoint(sub.endpoint)) {
      await remove(sub.endpoint); // never sent to: a stored address that is not a real https push address is dropped
      continue;
    }
    try {
      await sender({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } }, payload, vapid);
      delivered++;
    } catch (err) {
      const status = statusOf(err);
      if (status === 404 || status === 410) await remove(sub.endpoint);
    }
  }
  return { configured: true, total: subs.length, delivered, removed };
}
