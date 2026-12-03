/** "About you" (card F4): the few lines a person may write about themselves. Used by the screen and the server alike; the database holds the same limits. */

import { storable } from "../storable-text";

export interface AboutYou {
  role: string;
  businesses: string;
  goals: string;
}

export const ABOUT_LIMITS: Record<keyof AboutYou, number> = { role: 200, businesses: 1000, goals: 1000 };
export const ABOUT_LABELS: Record<keyof AboutYou, string> = { role: "Your role", businesses: "Your businesses or projects", goals: "Your goals right now" };
export const ABOUT_KEYS = ["role", "businesses", "goals"] as const;
export const EMPTY_ABOUT: AboutYou = { role: "", businesses: "", goals: "" };

export const isEmptyAbout = (a: AboutYou) => ABOUT_KEYS.every((k) => a[k].trim() === "");

/** The trimmed fields, or the words for what is wrong. Anything that is not three strings is refused: the server action is public. */
export function cleanAbout(input: unknown): { ok: true; about: AboutYou } | { ok: false; message: string } {
  const about = { ...EMPTY_ABOUT };
  for (const key of ABOUT_KEYS) {
    const value = (input as Record<string, unknown> | null | undefined)?.[key];
    if (typeof value !== "string") return { ok: false, message: "Couldn't read what you typed. Try again." };
    const text = storable(value).trim();
    if (text.length > ABOUT_LIMITS[key]) return { ok: false, message: `${ABOUT_LABELS[key]}: at most ${ABOUT_LIMITS[key]} characters.` };
    about[key] = text;
  }
  return { ok: true, about };
}
