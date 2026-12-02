import { PageContainer } from "./page-container";
import { Skeleton } from "@/components/ui/skeleton";

/** The loading state of a page: a title bar and a few cards, in the same container as the real page. */
export function PageSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <PageContainer aria-busy="true" aria-label="Loading">
      <Skeleton className="h-9 w-48" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-32 rounded-2xl" />
        ))}
      </div>
    </PageContainer>
  );
}
