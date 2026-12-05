import Link from "next/link";
import { ArrowLeft, Brain, Footprints } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import type { PalaceDetail } from "@/lib/self-mastery/palaces/store";
import { DraftPictures } from "./draft-pictures";
import { PalaceEditor } from "./palace-editor";
import { RUNG_WORDS, dueWords } from "@/lib/self-mastery/palaces/ladder";
import { houseOf } from "@/lib/self-mastery/palaces/house";

/** The page around one palace. */
export function PalacePage({ palace, editSpot }: { palace: PalaceDetail; editSpot?: string }) {
  const count = palace.placed.filter((p) => p.spot).length + palace.unplaced.length;
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library/palaces" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Memory palaces
      </Link>
      <PageHeader
        title={palace.title}
        description={`${count} ${count === 1 ? "item" : "items"} on ${palace.route.name}. Picture each item at its place, as big, odd and alive as you can.`}
      />
      {count > 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="palace-due">
          {palace.ladderStep === 0
            ? "Not learned yet. Walk it forward, then backward, to start the review schedule."
            : `Next walk ${dueWords(palace.dueAt, new Date()) ?? "not set"} · step ${palace.ladderStep} of 10 (${RUNG_WORDS[palace.ladderStep]} apart)`}
        </p>
      ) : null}
      {count > 0 ? (
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href={`/library/palaces/${palace.id}/walk`} data-testid="walk-link">
              <Footprints aria-hidden />
              Walk it
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/library/palaces/${palace.id}/walk?mode=recall`} data-testid="recall-link">
              <Brain aria-hidden />
              Recall it
            </Link>
          </Button>
          <Button asChild variant="ghost">
            <Link href={`/library/palaces/${palace.id}/walk?mode=recall&dir=backward`} data-testid="recall-backward-link">
              Recall backward
            </Link>
          </Button>
          {palace.route.kind === "house" && houseOf(palace.route.sceneVersion) ? (
            <>
              <Button asChild variant="outline">
                <Link href={`/library/palaces/${palace.id}/walk?view=3d`} data-testid="walk-3d-link">
                  Walk in 3D
                </Link>
              </Button>
              <Button asChild variant="ghost">
                <Link href={`/library/palaces/${palace.id}/walk?mode=recall&view=3d`} data-testid="recall-3d-link">
                  Recall in 3D
                </Link>
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      <DraftPictures palaceId={palace.id} empty={palace.placed.filter((p) => p.spot && !p.spot.image).length} />
      <PalaceEditor
        palaceId={palace.id}
        places={palace.placed.map(({ place, spot }) => ({ id: place.id, position: place.position, name: place.name, spot }))}
        unplaced={palace.unplaced}
        startEditing={editSpot}
      />
    </PageContainer>
  );
}
