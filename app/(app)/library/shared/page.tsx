import Link from "next/link";
import { PageContainer } from "@/components/shell/page-container";
import { SharedLibrary } from "@/components/groups/shared-library";
import { loadShared } from "@/lib/groups/load";
import { LOAD_FAILED, NOT_SET_UP } from "@/lib/groups/words";
import { getXp } from "@/lib/self-mastery/xp/get-xp";
import { createClient } from "@/lib/supabase/server";
import { requirePageUser } from "@/lib/supabase/auth";

export const metadata = { title: "Shared library" };

export default async function SharedPage() {
  const user = await requirePageUser();
  const shared = await loadShared(await createClient(), user.id, getXp).catch(() => "failed" as const);
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
        Library
      </Link>
      <h1 className="text-2xl font-semibold">Shared library</h1>
      {shared === "failed" ? (
        <p className="text-sm text-muted-foreground">{LOAD_FAILED}</p>
      ) : shared === null ? (
        <p className="text-sm text-muted-foreground">{NOT_SET_UP}</p>
      ) : (
        <SharedLibrary me={user.id} groups={shared.groups} codes={shared.codes} books={shared.books} pointsFailed={shared.pointsFailed} cut={shared.cut} />
      )}
    </PageContainer>
  );
}
