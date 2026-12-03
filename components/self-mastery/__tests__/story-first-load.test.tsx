// @vitest-environment node
/** What the server sends for the Stories page, before the browser has been asked whether it can read aloud: nothing about reading aloud either way. */
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StoriesView } from "../stories-view";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/app/(app)/library/[bookId]/story-actions", () => ({ makeLessonStory: vi.fn(), removeLessonStory: vi.fn() }));

describe("the Stories page before the browser has been asked", () => {
  it("says nothing about reading aloud, shows no controls and keeps the texts closed", () => {
    const html = renderToString(<StoriesView list={{ available: true, more: false, stories: [{ lessonId: "l1", bookId: "b1", bookTitle: "Book one", title: "First story", story: "Maya waits." }] }} />);
    expect(html).toContain("First story");
    expect(html).toContain("Maya waits.");
    expect(html).toContain("Read the text");
    expect(html).not.toMatch(/read aloud\. You can read|cannot-read|story-controls|Play from here|>\s*Play\s*</);
    expect(html).not.toMatch(/<details[^>]*\sopen\b/);
  });
});
