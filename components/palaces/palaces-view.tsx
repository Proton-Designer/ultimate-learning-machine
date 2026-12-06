import Link from "next/link";
import { ArrowLeft, Castle, Home, Plus, Route as RouteIcon, Video } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import type { ListedPalace, ListedRoute } from "@/lib/self-mastery/palaces/store";
import { STARTER_KINDS } from "@/lib/self-mastery/palaces/starters";
import { StarterRoutes } from "./starter-routes";
import { dueWords, isDue } from "@/lib/self-mastery/palaces/ladder";
import { learnedWords } from "@/lib/self-mastery/palaces/house-words";

const KIND_WORDS: Record<ListedRoute["kind"], string> = { own: "Your own", body: "Starter", car: "Starter", house: "3D house", video: "Your video" };

/** The Memory palaces page: the person's routes (and the starter routes they haven't added) and their palaces. Reading only. */
export function PalacesView({ routes, palaces, now = new Date() }: { routes: { available: boolean; routes: ListedRoute[] }; palaces: { available: boolean; palaces: ListedPalace[] }; now?: Date }) {
  const missing = STARTER_KINDS.filter((k) => !routes.routes.some((r) => r.kind === k));
  return (
    <PageContainer className="max-w-3xl">
      <Link href="/library" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Library
      </Link>
      <PageHeader
        title="Memory palaces"
        description="Put one idea on each place of a route you already know, then walk it to remember them in order."
        actions={
          routes.available ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link href="/library/palaces/routes/record">
                  <Video aria-hidden />
                  Record a walk
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/library/palaces/routes/new">
                  <Plus aria-hidden />
                  New route
                </Link>
              </Button>
            </div>
          ) : undefined
        }
      />
      {!routes.available ? (
        <p className="text-sm text-muted-foreground" data-testid="palaces-not-set-up">
          Memory palaces aren&apos;t set up on this server yet.
        </p>
      ) : (
        <>
          <section className="flex flex-col gap-3" aria-labelledby="your-routes">
            <h2 id="your-routes" className="text-base font-medium">
              Your routes
            </h2>
            {routes.routes.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="routes-empty">
                No routes yet. Add a starter route below, or make one from a place you know well.
              </p>
            ) : (
              <ul className="flex flex-col gap-2" data-testid="routes-list">
                {routes.routes.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/library/palaces/routes/${r.id}`}
                      className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2"
                    >
                      {r.kind === "video" ? <Video className="size-5 shrink-0 text-muted-foreground" aria-hidden /> : <RouteIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium text-foreground">{r.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {KIND_WORDS[r.kind]} · {r.placeCount} {r.placeCount === 1 ? "place" : "places"}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <StarterRoutes missing={missing} />

          <HouseBlock learnedAt={routes.routes.find((r) => r.kind === "house" && r.learnedAt)?.learnedAt ?? null} />

          <section className="flex flex-col gap-3" aria-labelledby="your-palaces">
            <div className="flex items-center justify-between gap-3">
              <h2 id="your-palaces" className="text-base font-medium">
                Your palaces
              </h2>
              {palaces.available && routes.routes.length > 0 ? (
                <Button asChild size="sm" variant="outline">
                  <Link href="/library/palaces/new" data-testid="new-palace">
                    <Plus aria-hidden />
                    New palace
                  </Link>
                </Button>
              ) : null}
            </div>
            {palaces.palaces.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="palaces-empty">
                No palaces yet. {routes.routes.length > 0 ? "Build one from a book or your own list." : "Add a route first."}
              </p>
            ) : (
              <ul className="flex flex-col gap-2" data-testid="palaces-list">
                {[...palaces.palaces].sort((a, b) => Number(isDue(b.dueAt, now)) - Number(isDue(a.dueAt, now))).map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/library/palaces/${p.id}`}
                      className="flex min-h-11 items-center gap-3 rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2"
                    >
                      <Castle className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium text-foreground">{p.title}</span>
                        <span className="text-xs text-muted-foreground">
                          {p.spotCount} {p.spotCount === 1 ? "item" : "items"} on {p.routeName}
                          {p.ladderStep === 0 ? " · not learned yet" : dueWords(p.dueAt, now) ? ` · ${dueWords(p.dueAt, now)}` : ""}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </PageContainer>
  );
}

/** The ULM House: what it is and the way to learn it, or when it was learned and the way to walk it again. */
function HouseBlock({ learnedAt }: { learnedAt: string | null }) {
  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4" aria-labelledby="ulm-house" data-testid="house-block">
      <h2 id="ulm-house" className="flex items-center gap-2 text-base font-medium">
        <Home className="size-5 text-muted-foreground" aria-hidden />
        ULM House
      </h2>
      {learnedAt ? (
        <>
          <p className="text-sm text-muted-foreground" data-testid="house-learned">
            Learned on {learnedWords(learnedAt)}. Build palaces on it like any route.
          </p>
          <Link href="/library/palaces/house/tour" className="w-fit text-sm underline underline-offset-4" data-testid="house-tour-link">
            Take the tour again
          </Link>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">One 3D house with 20 places in 4 rooms, the same for everyone. Take a short tour and a quiz once, then use it as a route.</p>
          <Button asChild size="sm" className="w-fit">
            <Link href="/library/palaces/house/tour" data-testid="house-tour-link">
              Learn the house
            </Link>
          </Button>
        </>
      )}
    </section>
  );
}
