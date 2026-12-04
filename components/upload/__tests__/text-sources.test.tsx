// "Paste text" and "Link" in "Add a book" (card F19): both end in the same upload as a picked .txt file.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedResult } from "@/lib/self-mastery/sources/from-podcast";
import { NO_CAPTIONS_MESSAGE, NO_TRANSCRIPT_MESSAGE, TOO_SHORT_MESSAGE, type LinkText } from "@/lib/self-mastery/sources/rules";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const prepare = vi.fn(async (..._a: unknown[]) => ({ ok: true as const, bookId: "b1", path: "u/b1.txt", token: "t", contentType: "text/plain" }));
const upload = vi.fn(async (..._a: unknown[]) => ({ data: {}, error: null }));
vi.mock("@/app/(app)/personal/self-mastery-actions", () => ({
  getBookProcessingRoute: async () => "inline",
  prepareBookUpload: (...a: unknown[]) => prepare(...a),
  finalizeBookUpload: async () => ({ ok: true, bookId: "b1" }),
  cancelBookUpload: async () => {},
}));
const readLink = vi.fn<(link: string) => Promise<LinkText>>();
const readFeed = vi.fn<(link: string) => Promise<FeedResult>>();
const readTranscript = vi.fn<(link: string, title: string, show: string) => Promise<LinkText>>();
vi.mock("@/app/(app)/library/source-actions", () => ({
  readLink: (link: string) => readLink(link),
  readFeed: (link: string) => readFeed(link),
  readTranscript: (link: string, title: string, show: string) => readTranscript(link, title, show),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) }, storage: { from: () => ({ uploadToSignedUrl: upload }) } }),
}));

import { feedWords } from "../text-sources";
import { UploadBookDialog } from "../upload-book-dialog";

async function open(tab: string) {
  const user = userEvent.setup();
  render(<UploadBookDialog />);
  await user.click(screen.getByTestId("add-book-trigger"));
  await user.click(screen.getByRole("button", { name: tab }));
  return user;
}
const uploadedText = async () => (upload.mock.calls[0]![2] as File).text();

beforeEach(() => vi.clearAllMocks());

describe("pasted text", () => {
  it("is added as a .txt file with its title; times at the start of lines are kept as places", async () => {
    const user = await open("Paste text");
    const talk = ["0:00 the first made-up part of a long talk about keeping a list", "0:40 the second made-up part about reading it every morning", "1:20 the third made-up part about crossing things off the list", "2:00 the last made-up part about starting a new one next week"].join("\n");
    await user.type(screen.getByLabelText("Title"), "My talk notes");
    await user.click(screen.getByLabelText("Text"));
    await user.paste(talk);
    await user.click(screen.getByRole("button", { name: "Use this text" }));
    expect(screen.getByTestId("text-summary")).toHaveTextContent(/Pasted text: \d+ words\./);
    expect(screen.getByLabelText("Title")).toHaveValue("My talk notes");
    expect(prepare).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    await vi.waitFor(() => expect(upload).toHaveBeenCalled());
    expect(prepare.mock.calls[0]!.slice(0, 5)).toEqual(["My talk notes", "", "standard", expect.any(Number), "My talk notes.txt"]);
    expect(prepare.mock.calls[0]![6]).toEqual({ from: "paste", link: undefined });
    expect(await uploadedText()).toContain("[0:40] the second made-up part");
  });

  it("needs a title and enough text", async () => {
    const user = await open("Paste text");
    await user.type(screen.getByLabelText("Text"), "Too short.");
    expect(screen.getByRole("button", { name: "Use this text" })).toBeDisabled();
    await user.type(screen.getByLabelText("Title"), "T");
    await user.click(screen.getByRole("button", { name: "Use this text" }));
    expect(screen.getByRole("alert")).toHaveTextContent(TOO_SHORT_MESSAGE);
    expect(screen.queryByTestId("text-summary")).not.toBeInTheDocument();
  });
});

describe("a link", () => {
  it("is read on the press, shown, and added as a .txt file", async () => {
    readLink.mockResolvedValue({ ok: true, kind: "captions", title: "A talk", author: null, text: "[0:00] made-up captions ".repeat(20).trim() });
    const user = await open("Link");
    await user.type(screen.getByLabelText("Article or YouTube link"), " https://youtu.be/dQw4w9WgXcQ ");
    expect(readLink).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Get the text" }));
    expect(await screen.findByTestId("text-summary")).toHaveTextContent("Captions read from YouTube: 60 words.");
    expect(readLink.mock.calls).toEqual([["https://youtu.be/dQw4w9WgXcQ"]]);
    expect(screen.getByLabelText("Title")).toHaveValue("A talk");
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    await vi.waitFor(() => expect(upload).toHaveBeenCalled());
    expect(prepare.mock.calls[0]![4]).toBe("A talk.txt");
    expect(prepare.mock.calls[0]![6]).toEqual({ from: "captions", link: "https://youtu.be/dQw4w9WgXcQ" });
  });

  it("what went wrong is said, the link stays, nothing is added", async () => {
    readLink.mockResolvedValueOnce({ ok: false, message: NO_CAPTIONS_MESSAGE }).mockRejectedValueOnce(new Error("down"));
    const user = await open("Link");
    await user.type(screen.getByLabelText("Article or YouTube link"), "https://youtu.be/dQw4w9WgXcQ");
    await user.click(screen.getByRole("button", { name: "Get the text" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(NO_CAPTIONS_MESSAGE);
    expect(screen.getByLabelText("Article or YouTube link")).toHaveValue("https://youtu.be/dQw4w9WgXcQ");
    await user.click(screen.getByRole("button", { name: "Get the text" }));
    await vi.waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Nothing was added|couldn't|didn't/i));
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe("a podcast feed", () => {
  const episode = (n: number) => ({ title: `Episode ${n}`, date: "2026-12-01", transcript: { url: `https://shows.example/${n}.vtt`, type: "vtt" as const } });
  const FEED: FeedResult = { ok: true, feed: { title: "A made-up show", episodes: [episode(1), episode(2)], total: 9, withTranscript: 2 } };
  async function show(result: FeedResult) {
    readFeed.mockResolvedValue(result);
    const user = await open("Podcast");
    await user.type(screen.getByLabelText("Podcast feed link"), " https://shows.example/a.rss ");
    await user.click(screen.getByRole("button", { name: "Show episodes" }));
    return user;
  }

  it("lists the episodes with a transcript; the one picked is added as a .txt file with its title and show", async () => {
    const user = await show(FEED);
    expect(await screen.findByTestId("podcast-episodes")).toHaveTextContent("2 of 9 episodes publish a transcript ULM can read.");
    expect(readFeed).toHaveBeenCalledExactlyOnceWith("https://shows.example/a.rss");
    expect(readTranscript).not.toHaveBeenCalled();
    readTranscript.mockResolvedValue({ ok: true, kind: "podcast", title: "Episode 2", author: "A made-up show", text: "[0:00] some made-up words of a talk" });
    await user.click(screen.getByRole("button", { name: "Use: Episode 2" }));
    expect(await screen.findByTestId("text-summary")).toHaveTextContent(/Transcript read from the podcast: \d+ words\./);
    expect(readTranscript).toHaveBeenCalledExactlyOnceWith("https://shows.example/2.vtt", "Episode 2", "A made-up show");
    expect(prepare).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    await vi.waitFor(() => expect(upload).toHaveBeenCalled());
    expect(prepare.mock.calls[0]!.slice(0, 2)).toEqual(["Episode 2", "A made-up show"]);
    expect(await uploadedText()).toContain("[0:00] some made-up words");
  });
  it("says when no episode publishes one, and that the list is cut", async () => {
    await show({ ok: true, feed: { title: "S", episodes: [], total: 4, withTranscript: 0 } });
    expect(await screen.findByTestId("podcast-episodes")).toHaveTextContent("No episode in this feed publishes a transcript ULM can read.");
    expect(feedWords({ title: "S", episodes: [episode(1)], total: 4, withTranscript: 3 })).toBe("3 of 4 episodes publish a transcript ULM can read. The first 1 is shown.");
    expect(feedWords({ title: "S", episodes: [], total: 0, withTranscript: 0 })).toBe("This feed has no episodes.");
  });
  it("a feed that can't be read, and a transcript that can't: said, nothing is added, the list stays", async () => {
    const user = await show({ ok: false, message: "That isn't a podcast feed." });
    expect(await screen.findByRole("alert")).toHaveTextContent("That isn't a podcast feed.");
    readFeed.mockResolvedValue(FEED);
    await user.click(screen.getByRole("button", { name: "Show episodes" }));
    readTranscript.mockResolvedValue({ ok: false, message: NO_TRANSCRIPT_MESSAGE });
    await user.click(await screen.findByRole("button", { name: "Use: Episode 1" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(NO_TRANSCRIPT_MESSAGE);
    expect(screen.getByRole("button", { name: "Use: Episode 2" })).toBeEnabled();
    expect(screen.queryByTestId("text-summary")).not.toBeInTheDocument();
  });
  it("no answer is said, not left hanging", async () => {
    readFeed.mockRejectedValue(new Error("network"));
    const user = await open("Podcast");
    await user.type(screen.getByLabelText("Podcast feed link"), "https://shows.example/a.rss");
    await user.click(screen.getByRole("button", { name: "Show episodes" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show episodes" })).toBeEnabled();
  });
});
