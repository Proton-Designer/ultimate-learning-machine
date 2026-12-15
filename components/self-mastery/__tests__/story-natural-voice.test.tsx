import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoryPlayer } from "../story-player";
import { resetNaturalVoiceAnswer } from "@/components/shared/use-natural-voice";
import { DEVICE_VOICE_NOTE } from "@/lib/tts/voices";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/app/(app)/library/[bookId]/story-actions", () => ({ makeLessonStory: vi.fn(), removeLessonStory: vi.fn() }));

let said: string[] = [];
function installDeviceVoice() {
  said = [];
  vi.stubGlobal("speechSynthesis", { speak: (u: { text: string }) => said.push(u.text), cancel: () => {}, getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      rate = 1;
      onend = null;
      onerror = null;
      onboundary = null;
      constructor(public text: string) {}
    },
  );
}
class SilentAudio {
  src = "";
  playbackRate = 1;
  onended = null;
  onerror = null;
  play() {
    return Promise.resolve();
  }
  pause() {}
}
const stories = [{ lessonId: "l1", bookId: "b1", bookTitle: "Book one", title: "First story", story: "Maya waits." }];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  resetNaturalVoiceAnswer();
  installDeviceVoice();
  vi.stubGlobal("Audio", SilentAudio);
});
afterEach(() => vi.unstubAllGlobals());

describe("stories with the natural voice", () => {
  it("no OpenAI key: the device's voice reads, with the one-line note", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: true, natural: false })));
    render(<StoryPlayer stories={stories} />);
    expect(await screen.findByTestId("voice-note")).toHaveTextContent(DEVICE_VOICE_NOTE);
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Play" })));
    expect(said).toEqual(["First story."]);
  });

  it("a key, but the natural voice fails: falls back to the device's voice and says so", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST" ? json({ ok: false, code: "failed", message: "x" }, 502) : json({ ok: true, natural: true })));
    vi.stubGlobal("fetch", fetchMock);
    render(<StoryPlayer stories={stories} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByTestId("voice-note")).not.toBeInTheDocument();
    act(() => void fireEvent.click(screen.getByRole("button", { name: "Play" })));
    await waitFor(() => expect(said).toEqual(["First story."]));
    expect(fetchMock.mock.calls.some(([u, i]) => u === "/api/tts" && i?.method === "POST")).toBe(true);
    expect(await screen.findByTestId("voice-note")).toHaveTextContent(DEVICE_VOICE_NOTE);
  });
});
