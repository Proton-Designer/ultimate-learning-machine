import Link from "next/link";
import { requirePageUser } from "@/lib/supabase/auth";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { SessionEntryCard } from "@/components/self-mastery/session/session-entry-card";
import { getDueSummary } from "@/app/(app)/personal/self-mastery-session-actions";

export const metadata = { title: "Review · ULM" };

export default async function ReviewPage() {
  await requirePageUser();
  const dueSummary = await getDueSummary();

  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title="Review" description="Answer from memory, then check yourself. Cards come back when you are about to forget them." />
      {dueSummary && dueSummary.hasBooks ? (
        <SessionEntryCard dueSummary={dueSummary} />
      ) : (
        <div className="flex flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="review-empty">
          <p className="text-sm font-medium">Nothing to review yet</p>
          <p className="text-sm text-muted-foreground">Cards appear here once a book has been added and processed.</p>
          <Link href="/library" className="text-sm underline underline-offset-4">
            Go to your library
          </Link>
        </div>
      )}
    </PageContainer>
  );
}
