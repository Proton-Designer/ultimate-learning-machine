import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_DOC } from "@/lib/reader/__fixtures__/sample-doc";
import { bookSections } from "@/lib/reader/book";
import { buildDocWords } from "@/lib/reader/doc-words";
import { DEFAULT_READER_SETTINGS } from "@/lib/reader/types";
import { resetBodyPinForTests } from "@/lib/client/use-body-pin";
import { ReaderApp } from "../reader-app";
// Book mode's font comes from next/font, which only exists in a Next build.
vi.mock("next/font/google", () => ({ Literata: () => ({ className: "", style: { fontFamily: "Literata" } }) }));

// jsdom has no layout, so every section is one page: a page turn crosses into the next section (chapter). The column
// maths itself is covered in lib/reader/__tests__/book.test.ts.
const dw = buildDocWords(SAMPLE_DOC);
const sections = bookSections(SAMPLE_DOC, dw);
const POS_KEY = "ulm.reader.position.b1";

function mount(props: Partial<React.ComponentProps<typeof ReaderApp>> = {}) {
  return render(<ReaderApp bookId="b1" doc={SAMPLE_DOC} backHref="/library" {...props} />);
}
const key = (k: string, init: KeyboardEventInit = {}) => act(() => void fireEvent.keyDown(document.body, { key: k, ...init }));

describe("Book mode", () => {
  beforeEach(() => {
    resetBodyPinForTests();
    localStorage.clear();
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  });
  afterEach(() => resetBodyPinForTests());

  it("is the view for a book with no saved view, with no tracker and a quiet bottom line", () => {
    mount({ serverPosition: { index: 0, updatedAt: 1 } });
    const view = screen.getByTestId("book-view");
    expect(view).toHaveAttribute("data-layout", "pages");
    expect(screen.getByRole("button", { name: "Book" })).toHaveAttribute("aria-pressed", "true");
    expect(view.querySelector("[data-active]")).toBeNull();
    expect(screen.queryByTestId("reader-controls")).toBeNull();
    expect(screen.queryByRole("button", { name: "Highlight this sentence" })).toBeNull();
    expect(screen.getByTestId("book-progress")).toHaveTextContent("0% of the book");
    expect(screen.getByTestId("book-time-left")).toHaveTextContent(/^\d+ min left in chapter$/);
    expect(screen.getByRole("progressbar", { name: "Progress in book" })).toHaveAttribute("aria-valuenow", "0");
  });

  it("a quote link still opens the Page view; a saved view still wins", () => {
    const first = mount({ startAt: 40 });
    expect(screen.getByTestId("page-view")).toBeInTheDocument();
    first.unmount();
    localStorage.setItem("ulm.reader.mode.b1", JSON.stringify("rsvp"));
    mount();
    expect(screen.getByTestId("rsvp-word")).toBeInTheDocument();
  });

  it("tap zones are labelled buttons; Next/Previous page and the arrow keys move the saved place", () => {
    mount({ serverPosition: { index: 0, updatedAt: 1 } });
    const next = screen.getByRole("button", { name: "Next page" });
    expect(screen.getByRole("button", { name: "Previous page" })).toBeInTheDocument();
    fireEvent.click(next);
    expect(JSON.parse(localStorage.getItem(POS_KEY)!).index).toBe(sections[1].firstWord);
    expect(screen.getByTestId("book-view").textContent).toContain(SAMPLE_DOC.chapters[1].title);
    key("ArrowLeft");
    expect(screen.getByTestId("book-view").textContent).toContain(SAMPLE_DOC.chapters[0].title);
    key("ArrowRight");
    key("ArrowRight");
    expect(screen.getByTestId("book-view").textContent).toContain(SAMPLE_DOC.chapters[2].title);
    // Up/Down never change the (fast-mode) speed here
    key("ArrowUp");
    expect(JSON.parse(localStorage.getItem("ulm.reader.settings") ?? "{}").wpm).toBeUndefined();
  });

  it("a swipe left turns forward", () => {
    mount({ serverPosition: { index: 0, updatedAt: 1 } });
    const zones = screen.getByRole("button", { name: "Next page" }).parentElement!;
    fireEvent.touchStart(zones, { touches: [{ clientX: 300, clientY: 200 }] });
    fireEvent.touchEnd(zones, { changedTouches: [{ clientX: 150, clientY: 210 }] });
    expect(screen.getByTestId("book-view").textContent).toContain(SAMPLE_DOC.chapters[1].title);
  });

  it("switching views keeps the place both ways", () => {
    mount({ serverPosition: { index: 0, updatedAt: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.click(screen.getByRole("button", { name: "Fast" }));
    expect(screen.getByTestId("rsvp-word").getAttribute("aria-label")).toBe(dw.words[sections[1].firstWord]);
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(screen.getByTestId("book-view").textContent).toContain(SAMPLE_DOC.chapters[1].title);
    expect(localStorage.getItem("ulm.reader.mode.b1")).toBe(JSON.stringify("book"));
  });

  it("a chapter pick goes to that chapter", () => {
    mount({ serverPosition: { index: 0, updatedAt: 1 } });
    fireEvent.click(screen.getByRole("button", { name: "Chapters" }));
    fireEvent.click(within(screen.getByTestId("chapter-list")).getByText(SAMPLE_DOC.chapters[2].title));
    expect(screen.getByTestId("book-view").textContent).toContain(SAMPLE_DOC.chapters[2].title);
    expect(screen.getByTestId("book-view").textContent).not.toContain(SAMPLE_DOC.chapters[0].title);
  });

  it("the Book layout setting switches to Scroll, is kept in this browser, and beats the server's default", () => {
    const first = mount({ serverSettings: { ...DEFAULT_READER_SETTINGS } });
    fireEvent.click(screen.getByRole("button", { name: "Reader settings" }));
    const group = screen.getByRole("group", { name: "Book layout" });
    expect(within(group).getByRole("button", { name: "Pages" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(group).getByRole("button", { name: "Scroll" }));
    expect(screen.getByTestId("book-view")).toHaveAttribute("data-layout", "scroll");
    expect(JSON.parse(localStorage.getItem("ulm.reader.settings")!).bookLayout).toBe("scroll");
    first.unmount();
    resetBodyPinForTests();
    mount({ serverSettings: { ...DEFAULT_READER_SETTINGS } });
    expect(screen.getByTestId("book-view")).toHaveAttribute("data-layout", "scroll");
  });

  it("Scroll layout renders the whole book as selectable text", () => {
    localStorage.setItem("ulm.reader.settings", JSON.stringify({ bookLayout: "scroll" }));
    mount();
    const view = screen.getByRole("region", { name: "Book text" });
    expect(view).toHaveAttribute("data-layout", "scroll");
    for (const c of SAMPLE_DOC.chapters) expect(view.textContent).toContain(c.title);
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  });
});
