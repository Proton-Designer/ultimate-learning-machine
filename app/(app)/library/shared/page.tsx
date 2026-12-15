import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { SharedLibrary } from "@/components/groups/shared-library";
import { loadShared } from "@/lib/groups/load";
import { periodInfo } from "@/lib/groups/periods";
import { pushActivity } from "@/lib/groups/push";
import { LOAD_FAILED, NOT_SET_UP } from "@/lib/groups/words";
import { createClient } from "@/lib/supabase/server";
import { getProfile, requirePageUser } from "@/lib/supabase/auth";

export const metadata = { title: "Friends" };

export default async function SharedPage() {
  const user = await requirePageUser();
  const client = await createClient();
  const timezone = (await getProfile())?.timezone ?? "UTC";
  const now = new Date();
  // the person's own numbers are sent first (if a minute old), so what they see of themselves is now
  const shared = await loadShared(client, user.id, () => pushActivity(client, user.id, timezone, 60_000, now), timezone, now).catch(() => "failed" as const);
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library" className="-mb-2 inline-flex min-h-11 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" />
        Library
      </Link>
      <h1 className="text-2xl font-semibold">Friends</h1>
      {shared === "failed" ? (
        <p className="text-sm text-muted-foreground">{LOAD_FAILED}</p>
      ) : shared === null ? (
        <p className="text-sm text-muted-foreground">{NOT_SET_UP}</p>
      ) : (
        <SharedLibrary me={user.id} groups={shared.groups} codes={shared.codes} books={shared.books} pointsFailed={shared.pointsFailed} cut={shared.cut} periods={periodInfo(timezone, now)} />
      )}
    </PageContainer>
  );
}
