import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { RouteEditor, type EditableRoute } from "./route-editor";
import { HouseRoute, type HouseRouteInfo } from "./house-route";

/** The page around the route editor: a new route, or one of the person's own. A house route is shown read only (`house`). */
export function RoutePage({ route, house }: { route?: EditableRoute; house?: HouseRouteInfo & { name: string } }) {
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library/palaces" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Memory palaces
      </Link>
      <PageHeader
        title={house ? house.name : route ? route.name : "New route"}
        description={
          house
            ? "The ULM House: 20 places in 4 rooms, in walking order. Each place will hold one idea."
            : "A route is a set of places you know well, in the order you would walk them. Each place will hold one idea."
        }
      />
      {house ? <HouseRoute route={house} /> : <RouteEditor route={route} />}
    </PageContainer>
  );
}
