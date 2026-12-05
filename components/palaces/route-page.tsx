import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { RouteEditor, type EditableRoute } from "./route-editor";

/** The page around the route editor: a new route, or one of the person's own. */
export function RoutePage({ route }: { route?: EditableRoute }) {
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library/palaces" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Memory palaces
      </Link>
      <PageHeader
        title={route ? route.name : "New route"}
        description="A route is a set of places you know well, in the order you would walk them. Each place will hold one idea."
      />
      <RouteEditor route={route} />
    </PageContainer>
  );
}
