import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { XpCard, XP_FAILED, XP_NOT, XP_RULE } from "../xp-card";

describe("XpCard", () => {
  it("shows the points and the rule", () => {
    render(<XpCard xp={{ total: 1250, week: 60, recall: 1000, freeRecall: 100, applied: 50, tests: 100 }} />);
    expect(screen.getByText(/1,250/)).toHaveTextContent("1,250 in all, 60 in the last 7 days");
    expect(screen.getByText("Cards 1000, written recall 100, applied 50, final tests 100")).toBeInTheDocument();
    for (const r of XP_RULE) expect(screen.getByText(r)).toBeInTheDocument();
    expect(screen.getByText(XP_NOT)).toBeInTheDocument();
  });
  it("points that couldn't be read are said, not shown as none", () => {
    render(<XpCard xp={null} />);
    expect(screen.getByText(XP_FAILED)).toBeInTheDocument();
    expect(screen.queryByText(/in all/)).not.toBeInTheDocument();
  });
});
