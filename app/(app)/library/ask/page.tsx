import Link from "next/link";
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
      <Link href="/library" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
        Library
      </Link>
      <h1 className="text-2xl font-semibold">Ask your library</h1>
      <AskLibrary />
    </PageContainer>
  );
}
