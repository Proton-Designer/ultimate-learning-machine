import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CalibrationCard, COMPARE_FAILED, SURE_ABOUT, SURE_FAILED, SURE_NONE, TOO_FEW_SURE, type SureMisses } from "../calibration-card";
import type { ConfidenceBucketStats } from "@/lib/self-mastery/overconfidence";

const buckets: ConfidenceBucketStats[] = [
  { confidence: "sure", sampleSize: 20, actualCorrectRate: 0.5, belowMinimum: false },
  { confidence: "think_so", sampleSize: 0, actualCorrectRate: null, belowMinimum: true },
  { confidence: "guessing", sampleSize: 3, actualCorrectRate: 1, belowMinimum: true },
];

const none: SureMisses = { shown: [], total: 0 };
const spot = (n: number) => ({ lessonId: `l${n}`, title: `Idea ${n}`, bookId: `b${n}`, bookTitle: `Book ${n}` }) as SureMisses["shown"][number];
const thin = { status: "insufficient_data", sampleSize: 7, minimumRequired: 20 } as const;

describe("CalibrationCard", () => {
  it("with too little history it says so and draws no conclusion", () => {
    render(<CalibrationCard sure={none} verdict={{ status: "insufficient_data", sampleSize: 7, minimumRequired: 20 }} />);
    expect(screen.getByText(/7 of the 20 reviews/)).toBeInTheDocument();
    expect(screen.queryByText(/you remember it/)).not.toBeInTheDocument();
  });

  it("names the overconfidence with the real number and shows each level, never a made-up rate", () => {
    render(<CalibrationCard sure={none} verdict={{ status: "overconfident", buckets, totalSample: 23, sureActualCorrectRate: 0.5 }} />);
    expect(screen.getByText(/you remember it 50% of the time/)).toBeInTheDocument();
    expect(screen.getByText(/Sure: 50% remembered \(20\)/)).toBeInTheDocument();
    expect(screen.getByText("Think so: no reviews yet")).toBeInTheDocument();
    expect(screen.getByText("Guessing: 3 so far, too few to read")).toBeInTheDocument();
    expect(screen.getByText(/Based on your last 23 reviews/)).toBeInTheDocument();
  });

  it("calibrated says so with the real number", () => {
    const right: ConfidenceBucketStats[] = [{ confidence: "sure", sampleSize: 20, actualCorrectRate: 0.9, belowMinimum: false }];
    render(<CalibrationCard sure={none} verdict={{ status: "calibrated", buckets: right, totalSample: 30 }} />);
    expect(screen.getByText('When you say "Sure", you usually are right: you remember it 90% of the time.')).toBeInTheDocument();
    expect(screen.queryByText(/feels surer than it is/)).not.toBeInTheDocument();
  });

  it.each([
    ["none", { confidence: "sure", sampleSize: 0, actualCorrectRate: null, belowMinimum: true }],
    ["too few", { confidence: "sure", sampleSize: 4, actualCorrectRate: 0.25, belowMinimum: true }],
  ] as const)("claims nothing about Sure when there are %s such answers, whatever the verdict is called", (_name, sure) => {
    render(<CalibrationCard sure={none} verdict={{ status: "calibrated", buckets: [sure], totalSample: 30 }} />);
    expect(screen.getByText(TOO_FEW_SURE)).toBeInTheDocument();
    expect(screen.queryByText(/usually are right/)).not.toBeInTheDocument();
  });

  it("names the ideas missed after Sure, each linking to its lesson, also with too little history", () => {
    render(<CalibrationCard verdict={thin} sure={{ shown: [spot(1), spot(2)], total: 2 }} />);
    const list = screen.getByRole("list", { name: "Sure, but missed" });
    expect(within(list).getAllByRole("link").map((a) => [a.getAttribute("href"), a.textContent])).toEqual([
      ["/library/b1#lesson-l1", "Idea 1Book 1"],
      ["/library/b2#lesson-l2", "Idea 2Book 2"],
    ]);
    expect(screen.getByText(SURE_ABOUT)).toBeInTheDocument();
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All weak spots" })).toHaveAttribute("href", "/review/weak-spots");
  });

  it("says how many there are when it names only some", () => {
    render(<CalibrationCard verdict={thin} sure={{ shown: [1, 2, 3, 4, 5].map(spot), total: 8 }} />);
    expect(screen.getByText(`${SURE_ABOUT} Showing 5 of 8.`)).toBeInTheDocument();
  });

  it("none and not readable are different sentences; the way to all weak spots stays", () => {
    const first = render(<CalibrationCard verdict={thin} sure={none} />);
    expect(screen.getByText(SURE_NONE)).toBeInTheDocument();
    expect(screen.queryByText(SURE_FAILED)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All weak spots" })).toBeInTheDocument();
    first.unmount();
    render(<CalibrationCard verdict={thin} sure={null} />);
    expect(screen.getByText(SURE_FAILED)).toBeInTheDocument();
    expect(screen.queryByText(SURE_NONE)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All weak spots" })).toBeInTheDocument();
  });

  it("a comparison that couldn't be read is said, and the list still shows", () => {
    render(<CalibrationCard verdict={null} sure={{ shown: [spot(1)], total: 1 }} />);
    expect(screen.getByText(COMPARE_FAILED)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Idea 1/ })).toBeInTheDocument();
    expect(screen.queryByText(/Not enough yet/)).not.toBeInTheDocument();
  });
});
