// "Paste text" and "Link" in "Add a book" (card F19): both end in the same upload as a picked .txt file.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NO_CAPTIONS_MESSAGE, TOO_SHORT_MESSAGE, type LinkText } from "@/lib/self-mastery/sources/rules";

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
vi.mock("@/app/(app)/library/source-actions", () => ({ readLink: (link: string) => readLink(link) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) }, storage: { from: () => ({ uploadToSignedUrl: upload }) } }),
}));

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
