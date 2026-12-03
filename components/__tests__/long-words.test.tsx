import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FeedItem } from "@/lib/self-mastery/feed/build-feed";
import type { BookDetailLesson } from "@/lib/self-mastery/types";
import { SAMPLE_DOC } from "@/lib/reader/__fixtures__/sample-doc";
import { buildDocWords } from "@/lib/reader/doc-words";

/**
 * A very long unbroken word (a web address, a joined-up title) must wrap on a phone instead of running past it. jsdom has no layout, so these pin the class
 * on the box that holds each such text; the widths themselves were measured in a real browser (card notes). `break-words` is NOT enough where the text sits
 * in a row or a start-aligned column, so it is `overflow-wrap: anywhere` everywhere here.
 */
const WRAPS = '[class*="[overflow-wrap:anywhere]"]';
const LONG = "Photosynthesisandotherextraordinarilylongunbrokenwords";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: vi.fn(), recordVerdict: vi.fn() }));
vi.mock("@/components/self-mastery/provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));
vi.mock("@/app/(app)/personal/teach-back-actions", () => ({
  getTeachableLessons: async () => [{ id: "l1", title: "PhotosynthesisandotherextraordinarilylongunbrokenwordsLesson", coreClaim: null }],
  submitTeachBack: vi.fn(),
  getLessonFeedbackState: async () => ({
    notes: [{ id: "n1", attempt: "PhotosynthesisandotherextraordinarilylongunbrokenwordsAttempt", feedback: "PhotosynthesisandotherextraordinarilylongunbrokenwordsFeedback", followUpQuestions: ["PhotosynthesisandotherextraordinarilylongunbrokenwordsFollow"], suggestedRating: null, sourceLabel: "PhotosynthesisandotherextraordinarilylongunbrokenwordsSource", createdAt: "2026-12-01T00:00:00Z", isNew: false }],
    pending: false,
  }),
  markLessonFeedbackSeen: vi.fn(async () => {}),
}));
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ revealCardAnswer: vi.fn(), gradeCard: vi.fn() }));
vi.mock("@/app/(app)/feed/actions", () => ({ startFeedSession: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

const { LessonCard } = await import("@/components/self-mastery/lesson-card");
const { VerdictCard } = await import("@/components/promotions/verdict-card");
const { TeachBackPanel } = await import("@/components/self-mastery/teach-back-panel");
const { FeedScreen } = await import("@/components/feed/feed-screen");
const { PageView } = await import("@/components/reader/page-view");
const { Dialog, DialogContent, DialogTitle } = await import("@/components/ui/dialog");
const { HighlightsDialog } = await import("@/components/reader/highlights-dialog");

const holds = (text: string) => expect(screen.getAllByText(text, { exact: false })[0]!.closest(WRAPS)).not.toBeNull();

describe("very long unbroken words wrap on a phone", () => {
  it("a lesson on the book page: heading, why, idea, how to use it and the section name", () => {
    const lesson = { id: "l1", title: `${LONG}Heading`, coreClaim: `${LONG}Idea`, mechanism: `${LONG}Why`, actionTemplate: `${LONG}How`, evidenceStrength: null, provenanceQuote: "q", pageRef: 3, sourceChunkId: null, sectionTitle: `${LONG}Section`, memoryStrength: 0, cards: [] } as unknown as BookDetailLesson;
    render(<LessonCard lesson={lesson} />);
    for (const part of ["Heading", "Why", "Idea", "How", "Section"]) holds(`${LONG}${part}`);
  });

  it("a due check-in: the promise and the lesson's name", () => {
    render(<VerdictCard promotion={{ id: "p1", lessonId: "l1", lessonTitle: `${LONG}Name`, acceptedText: `${LONG}Promise`, startedLabel: "Tuesday", timesDeferred: 0, answered: 0 }} />);
    holds(`${LONG}Promise`);
    holds(`${LONG}Name`);
  });

  it("Explain it back: the book and lesson buttons and the feedback", async () => {
    const user = userEvent.setup();
    render(<TeachBackPanel books={[{ id: "b1", title: `${LONG}Book` }]} />);
    holds(`${LONG}Book`);
    await user.click(screen.getByRole("button", { name: `${LONG}Book` }));
    await user.click(await screen.findByRole("button", { name: `${LONG}Lesson` }));
    await waitFor(() => expect(screen.getByTestId("agent-feedback-notes")).toBeInTheDocument());
    for (const part of ["Lesson", "Attempt", "Feedback", "Follow", "Source"]) holds(`${LONG}${part}`);
  });

  it("the feed: an idea card and a question card", () => {
    Element.prototype.scrollTo = vi.fn() as never;
    const items: FeedItem[] = [
      { kind: "lesson", id: "l1", title: `${LONG}Title`, why: `${LONG}Because`, action: `${LONG}Do`, bookTitle: `${LONG}From` },
      { kind: "quiz", cardId: "c1", lessonId: "l1", prompt: `${LONG}Question` },
    ];
    render(<FeedScreen items={items} />);
    for (const part of ["Title", "Because", "Do", "From", "Question"]) holds(`${LONG}${part}`);
  });

  it("the reader's page view", () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = vi.fn() as never;
    render(<PageView doc={SAMPLE_DOC} dw={buildDocWords(SAMPLE_DOC)} index={0} playing={false} fontScale={1} onSeek={() => {}} />);
    expect(screen.getByTestId("page-view").querySelector("article")!.className).toContain("[overflow-wrap:anywhere]");
    vi.unstubAllGlobals();
  });

  it("every dialog, whatever it holds", () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>t</DialogTitle>
          <p>{`${LONG}Inside`}</p>
        </DialogContent>
      </Dialog>,
    );
    holds(`${LONG}Inside`);
  });

  it("a saved highlight in the reader's list", () => {
    render(<HighlightsDialog open onOpenChange={() => {}} chapters={[{ title: `${LONG}Chapter`, firstWord: 0 } as never]} highlights={[{ id: "h1", startWord: 0, endWord: 1, text: `${LONG}Marked`, note: null, createdAt: "2026-12-01T00:00:00Z" } as never]} onJump={() => {}} onDelete={() => {}} />);
    holds(`${LONG}Marked`);
    holds(`${LONG}Chapter`);
  });
});
