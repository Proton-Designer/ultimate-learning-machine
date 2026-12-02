import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CalibrationCard } from "../calibration-card";
import type { ConfidenceBucketStats } from "@/lib/self-mastery/overconfidence";

const buckets: ConfidenceBucketStats[] = [
  { confidence: "sure", sampleSize: 20, actualCorrectRate: 0.5, belowMinimum: false },
  { confidence: "think_so", sampleSize: 0, actualCorrectRate: null, belowMinimum: true },
  { confidence: "guessing", sampleSize: 3, actualCorrectRate: 1, belowMinimum: true },
];

describe("CalibrationCard", () => {
  it("with too little history it says so and draws no conclusion", () => {
    render(<CalibrationCard verdict={{ status: "insufficient_data", sampleSize: 7, minimumRequired: 20 }} />);
    expect(screen.getByText(/7 of the 20 reviews/)).toBeInTheDocument();
    expect(screen.queryByText(/matches how it turns out/)).not.toBeInTheDocument();
  });

  it("names the overconfidence with the real number and shows each level, never a made-up rate", () => {
    render(<CalibrationCard verdict={{ status: "overconfident", buckets, totalSample: 23, sureActualCorrectRate: 0.5 }} />);
    expect(screen.getByText(/you remember it 50% of the time/)).toBeInTheDocument();
    expect(screen.getByText(/Sure: 50% remembered \(20\)/)).toBeInTheDocument();
    expect(screen.getByText("Think so: no reviews yet")).toBeInTheDocument();
    expect(screen.getByText("Guessing: 3 so far, too few to read")).toBeInTheDocument();
    expect(screen.getByText(/Based on your last 23 reviews/)).toBeInTheDocument();
  });

  it("calibrated says so plainly", () => {
    render(<CalibrationCard verdict={{ status: "calibrated", buckets, totalSample: 30 }} />);
    expect(screen.getByText(/matches how it turns out/)).toBeInTheDocument();
    expect(screen.queryByText(/feels surer than it is/)).not.toBeInTheDocument();
  });
});
