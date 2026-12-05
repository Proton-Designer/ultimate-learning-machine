import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePageUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { ensureHouseRoute, loadRoute } from "@/lib/self-mastery/palaces/store";
import { learnedWords } from "@/lib/self-mastery/palaces/house-words";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { HouseTour } from "@/components/palaces/house-tour";

export const metadata = { title: "ULM House tour · ULM" };

/** The ULM House tour: the person's house route is made the first time (always the same 20 places), then they walk it and take the quiz. */
export default async function HouseTourPage() {
  const user = await requirePageUser();
  const client = await createClient();
  let route: { id: string; learnedAt: string | null } | null = null;
  try {
    const id = await ensureHouseRoute(client, user.id);
    route = await loadRoute(client, user.id, id);
  } catch (error) {
    if (!isTableMissing(typeof error === "object" && error !== null ? (error as { code?: string }) : null)) throw error;
  }
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library/palaces" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Memory palaces
      </Link>
      <PageHeader
        title="Learn the ULM House"
        description="One house, the same for everyone: 20 places in 4 rooms. Learn it once and it works like a home you know by heart."
      />
      {route ? (
        <>
          {route.learnedAt ? (
            <p className="text-sm text-muted-foreground" data-testid="house-learned-on">
              You learned the house on {learnedWords(route.learnedAt)}. Walk it again any time to keep it fresh.
            </p>
          ) : null}
          <HouseTour routeId={route.id} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="palaces-not-set-up">
          Memory palaces aren&apos;t set up on this server yet.
        </p>
      )}
    </PageContainer>
  );
}
