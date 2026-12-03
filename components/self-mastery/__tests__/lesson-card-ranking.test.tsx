import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BookDetailLesson } from "@/lib/self-mastery/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: vi.fn(), recordVerdict: vi.fn() }));
vi.mock("@/app/(app)/library/[bookId]/example-actions", () => ({ makeOwnExample: vi.fn(), removeOwnExample: vi.fn() }));
vi.mock("../provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));

const { LessonCard } = await import("../lesson-card");

const lesson = { id: "l", title: "Spacing", coreClaim: null, mechanism: null, actionTemplate: null, evidenceStrength: null, provenanceQuote: "q", pageRef: null, sourceChunkId: null, sectionTitle: null, memoryStrength: 0, cards: [] } as unknown as BookDetailLesson;
const said = () => screen.queryByTestId("lesson-ranking")?.textContent ?? null;

describe("a lesson's group in the ranking", () => {
  it.each([
    ["core", "Core"],
    ["useful", "Useful"],
    ["nice", "Nice to know"],
  ] as const)("%s is shown as %s, as the person's AI's word, with its reason", (tier, words) => {
    render(<LessonCard lesson={lesson} ranking={{ tier, reason: "The rest rests on it." }} />);
    expect(said()).toBe(`${words} (your AI): The rest rests on it.`);
  });

  it("an idea added after the ranking says so", () => {
    render(<LessonCard lesson={lesson} ranking="unranked" />);
    expect(said()).toBe("Added after the ranking: not ranked.");
  });

  it("without a ranking nothing is claimed", () => {
    render(<LessonCard lesson={lesson} />);
    expect(said()).toBeNull();
  });
});
