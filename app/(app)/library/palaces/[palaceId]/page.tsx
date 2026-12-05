import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { loadPalace } from "@/lib/self-mastery/palaces/store";
import { PalacePage } from "@/components/palaces/palace-page";

/** Drafting pictures waits up to 45 s for the person's AI. */
export const maxDuration = 60;

export const metadata = { title: "Palace · ULM" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One of the person's palaces: its places with their items, to change. Anything that is not their palace is a 404. */
export default async function ShowPalacePage({ params, searchParams }: { params: Promise<{ palaceId: string }>; searchParams: Promise<{ edit?: string | string[] }> }) {
  const { palaceId } = await params;
  const { edit } = await searchParams;
  if (!UUID.test(palaceId)) notFound();
  const user = await requirePageUser();
  const palace = await loadPalace(await createClient(), user.id, palaceId);
  if (!palace) notFound();
  return <PalacePage palace={palace} editSpot={typeof edit === "string" && UUID.test(edit) ? edit : undefined} />;
}
