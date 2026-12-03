import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const askMyLibrary = vi.fn();
vi.mock("@/app/(app)/library/ask/actions", () => ({ askMyLibrary: (...a: unknown[]) => askMyLibrary(...a) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

import { AskLibrary, BLOCKER_WORDS, KEPT_WORDS, NONE_WORDS } from "../ask-library";

const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const press = async () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Ask" })));
const source = (n: number) => ({ n, bookTitle: "Make It Stick", place: `page ${n}`, href: `/read/b?find=${n}`, inReader: true, text: `passage ${n}` });

beforeEach(() => vi.clearAllMocks());

describe("Ask your library", () => {
  it("each statement carries its passage, only cited passages are listed with a link, and a follow-up takes the turn along", async () => {
    askMyLibrary.mockResolvedValue({ status: "answered", claims: [{ text: "Spacing helps.", from: [2] }], leftOut: 1, found: "words", sources: [source(1), source(2)] });
    render(<AskLibrary />);
    expect(screen.getByText((t) => t.includes(KEPT_WORDS))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
    type("Why?");
    await press();
    expect(askMyLibrary).toHaveBeenCalledWith("Why?", []);
    expect(screen.getByTestId("ask-claim")).toHaveTextContent("Spacing helps. [2]");
    expect(screen.getByRole("link", { name: "[2] Make It Stick, page 2" })).toHaveAttribute("href", "/read/b?find=2");
    expect(screen.queryByText("passage 1")).toBeNull();
    expect(screen.getByText("1 statement named no passage and is left out.")).toBeInTheDocument();
    expect(box().value).toBe("");
    type("And then?");
    await press();
    expect(askMyLibrary).toHaveBeenLastCalledWith("And then?", [{ question: "Why?", answer: "Spacing helps." }]);
  });
  it.each([
    [{ status: "none" }, NONE_WORDS],
    [{ status: "blocked", blocker: "no_key" }, BLOCKER_WORDS.no_key],
    [{ status: "failed", message: "Nope." }, "Nope."],
  ])("%o is said and the question stays", async (result, words) => {
    askMyLibrary.mockResolvedValue(result);
    render(<AskLibrary />);
    type("Why?");
    await press();
    expect(screen.getByTestId("ask-said")).toHaveTextContent(words);
    expect(box().value).toBe("Why?");
    expect(screen.queryByTestId("ask-turn")).toBeNull();
  });
  it("a question too long is not cut and not sent", () => {
    render(<AskLibrary />);
    type("x".repeat(503));
    expect(screen.getByText("3 characters more than can be asked (500). Shorten it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });
});
