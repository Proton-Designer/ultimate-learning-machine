import Link from "next/link";
import { ArrowLeft, Footprints } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import type { PalaceDetail } from "@/lib/self-mastery/palaces/store";
import { DraftPictures } from "./draft-pictures";
import { PalaceEditor } from "./palace-editor";

/** The page around one palace. */
export function PalacePage({ palace }: { palace: PalaceDetail }) {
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
        <Button asChild className="w-fit">
          <Link href={`/library/palaces/${palace.id}/walk`} data-testid="walk-link">
            <Footprints aria-hidden />
            Walk it
          </Link>
        </Button>
      ) : null}
      <DraftPictures palaceId={palace.id} empty={palace.placed.filter((p) => p.spot && !p.spot.image).length} />
      <PalaceEditor
        palaceId={palace.id}
        places={palace.placed.map(({ place, spot }) => ({ id: place.id, position: place.position, name: place.name, spot }))}
        unplaced={palace.unplaced}
      />
    </PageContainer>
  );
}
