import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { WalkRecorder } from "./walk-recorder";

/** The page around the walk recorder. */
export function RecordRoutePage({ userId }: { userId: string }) {
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library/palaces" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Memory palaces
      </Link>
      <PageHeader title="Record a walk" description="Walk a place you know with your phone and tap Stop here at each place. The video becomes a route you can build palaces on." />
      <WalkRecorder userId={userId} />
    </PageContainer>
  );
}
