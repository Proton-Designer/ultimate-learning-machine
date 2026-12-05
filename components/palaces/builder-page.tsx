import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";

/** The page around the palace builder. */
export function BuilderPage({ available, children }: { available: boolean; children: ReactNode }) {
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library/palaces" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Memory palaces
      </Link>
      <PageHeader title="New palace" description="Pick what to remember and a route to put it on. Each place on the route holds one item, in order." />
      {available ? (
        children
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="palaces-not-set-up">
          Memory palaces aren&apos;t set up on this server yet.
        </p>
      )}
    </PageContainer>
  );
}
