import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import type { ListedStory } from "@/lib/self-mastery/stories/store";
import { StoryPlayer } from "./story-player";

/** The Stories page's states: not set up, none yet, or the list with its player. */
export function StoriesView({ list }: { list: { available: boolean; stories: ListedStory[]; more: boolean } }) {
  return (
    <PageContainer className="max-w-2xl">
      <Link href="/library" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Library
      </Link>
      <PageHeader title="Stories" description="Short invented stories from your lessons, read aloud by your browser. Made by your AI; they can be wrong." />
      {!list.available ? (
        <p className="text-sm text-muted-foreground">Stories aren&apos;t set up on this server yet.</p>
      ) : list.stories.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="stories-empty">
          No stories yet. Open a book from your library and press Make a story on a lesson.
        </p>
      ) : (
        <>
          {/* a changed list is a new reading: the player starts afresh (a page refresh with the same stories leaves it playing) */}
          <StoryPlayer key={JSON.stringify(list.stories.map((s) => [s.lessonId, s.title, s.story]))} stories={list.stories} />
          {list.more ? <p className="text-xs text-muted-foreground">Only your newest {list.stories.length} stories are shown.</p> : null}
        </>
      )}
    </PageContainer>
  );
}
