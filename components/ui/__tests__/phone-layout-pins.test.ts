// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 15e P10/P11. jsdom cannot lay anything out, so these pin the CHOICES that were measured in a real browser at 390 and 320 px
 * (every control at least 44 px tall, nothing wider than the screen): if one of them is changed or removed, this fails and the
 * measurement has to be done again (RUN/card15e-notes.md says how: card15d-browser-tools/measure15e.mjs).
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("P10: 44 px touch targets on a phone", () => {
  it("the global rule: buttons, summaries, selects, text areas, tabs and text inputs are at least 44 px tall below 640 px, except switches and what opts out", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/@media \(max-width: 639px\)/);
    const rule = css.slice(css.indexOf("@media (max-width: 639px)"));
    expect(rule).toContain("min-height: 44px");
    for (const sel of ["button", "summary", "select", "textarea", '[role="button"]', '[role="tab"]', "input:not("]) expect(rule).toContain(sel);
    expect(rule).toContain('[role="switch"]'); // excluded: a switch is widened by its hit area, not stretched
    expect(rule).toContain('[data-touch="exempt"]');
    expect(rule).toContain('[type="checkbox"]');
  });

  it("every Button size has a 44 px phone size (the icon sizes in both directions)", () => {
    const src = read("components/ui/button.tsx");
    const sizes = src.slice(src.indexOf("size: {"), src.indexOf("defaultVariants"));
    for (const name of ["default", "xs", "sm", "lg"]) expect(sizes).toMatch(new RegExp(`${name}:\\s*\\n?\\s*"h-\\d+ max-sm:h-11 `));
    for (const name of ["icon", "icon-xs", "icon-sm", "icon-lg"]) expect(sizes).toMatch(new RegExp(`"?${name}"?:\\s*\\n?\\s*"size-\\d+ max-sm:size-11`));
  });

  it("the switch's hit area is widened to 44 px tall on a phone", () => {
    expect(read("components/ui/switch.tsx")).toContain("max-sm:after:-inset-y-3.5");
  });

  it("controls outside the Button component that were measured too small were given a 44 px phone size", () => {
    expect(read("app/(app)/layout.tsx")).toMatch(/<header className="hidden [^"]*sm:flex/); // the ULM link sits in a header that phones don't show (December 2026 redesign: the floating nav does the job)
    expect(read("components/self-mastery/book-detail-view.tsx")).toContain("max-sm:min-h-11"); // the Library back link
    expect(read("components/settings/notification-settings.tsx")).toContain("max-sm:min-h-11"); // the row of the switch
    expect(read("components/shared/speak-answer.tsx")).toContain("inline-flex min-h-11"); // the Speak button (card F12; it was the review screen's own dictate button)
    expect(read("components/self-mastery/session/retrieval-session-overlay.tsx")).toContain("<SpeakAnswer"); // and the review screen uses it
    expect(read("components/reader/reader-app.tsx")).toContain("min-h-11 rounded-full px-3"); // Fast / Page
    expect(read("components/reader/reader-controls.tsx")).toContain('className="h-11 w-full cursor-pointer'); // the position slider
    for (const p of ["app/page.tsx", "app/(auth)/login/page.tsx", "app/(auth)/forgot-password/page.tsx"]) expect(read(p)).toContain("max-sm:min-h-11");
  });
});

describe("P11: nothing wider than the screen at 320 px", () => {
  it("the book page: the title takes the width beside the cover and wraps anywhere, the Read button gets its own row", () => {
    const src = read("components/self-mastery/book-detail-view.tsx");
    expect(src).toContain("max-sm:flex-wrap");
    expect(src).toContain("min-w-0 [overflow-wrap:anywhere] max-sm:flex-1 max-sm:basis-0");
    expect(src).toContain("max-sm:ml-0 max-sm:basis-full");
  });
  it("the reader: the header wraps (title beside the back button, controls under it) and so does the bottom control row", () => {
    const app = read("components/reader/reader-app.tsx");
    expect(app).toContain("max-sm:flex-wrap");
    expect(app).toContain("max-sm:basis-[calc(100%-3rem)]");
    expect(read("components/reader/reader-controls.tsx")).toContain("max-sm:flex-wrap max-sm:justify-center");
  });
});
