import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { requirePageUser } from "@/lib/supabase/auth";
import { AskLibrary } from "@/components/self-mastery/ask-library";

export const metadata = { title: "Ask your library" };
/** One search and one answer from the person's AI provider (40 s at most). */
export const maxDuration = 60;

export default async function AskPage() {
  await requirePageUser();
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library" className="inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Library
      </Link>
      <h1 className="text-2xl font-semibold">Ask your library</h1>
      <AskLibrary />
    </PageContainer>
  );
}
