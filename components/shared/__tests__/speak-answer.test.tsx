import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FINISHING_WORDS, LISTENING_WORDS, PROBLEM_WORDS, SPEECH_PRIVACY } from "@/lib/client/speech";
import { SpeakAnswer } from "../speak-answer";
import { FakeRecognizer, heard } from "./fake-recognizer";

function Box({ max = 100, stop = false, start = "" }: { max?: number; stop?: boolean; start?: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <textarea aria-label="box" value={value} onChange={(e) => setValue(e.target.value)} />
      <SpeakAnswer value={value} onChange={setValue} max={max} stop={stop} />
    </>
  );
}
const box = () => screen.getByRole("textbox", { name: "box" }) as HTMLTextAreaElement;
const button = () => screen.getByTestId("speak").querySelector("button")!;
const status = () => screen.getByTestId("speak-status").textContent;
const press = () =>
  act(() => {
    fireEvent.click(button());
  });

beforeEach(() => {
  FakeRecognizer.made = [];
  vi.stubGlobal("webkitSpeechRecognition", FakeRecognizer);
});
afterEach(() => vi.unstubAllGlobals());

describe("the Speak button", () => {
  it("nothing at all where the browser cannot do it, and nothing in the server's page", () => {
    expect(renderToString(<SpeakAnswer value="" onChange={() => {}} max={10} />)).toBe("");
    vi.unstubAllGlobals();
    render(<Box />);
    expect(screen.queryByTestId("speak")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("before any use: says where the sound may go; the microphone is not opened", () => {
    render(<Box />);
    expect(button()).toHaveTextContent("Speak");
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(button()).toHaveAttribute("type", "button");
    expect(screen.getByText(SPEECH_PRIVACY)).toBeInTheDocument();
    expect(status()).toBe("");
    expect(FakeRecognizer.made).toHaveLength(0);
  });

  it("says it is listening exactly while it is; words go after what was typed, into the same box, still editable", () => {
    render(<Box start="the" />);
    press();
    expect(button()).toHaveTextContent("Stop listening");
    expect(button()).toHaveAttribute("aria-pressed", "true");
    expect(status()).toBe(LISTENING_WORDS);
    act(() => {
      heard().hear("hippocampus");
      heard().hear("stores it");
    });
    expect(box().value).toBe("the hippocampus stores it");
    fireEvent.change(box(), { target: { value: "edited" } });
    act(() => heard().hear("again"));
    expect(box().value).toBe("edited again");
    press();
    expect(button()).toHaveTextContent("Finishing…");
    expect(button()).toBeDisabled();
    expect(button()).toHaveAttribute("aria-pressed", "true");
    expect(status()).toBe(FINISHING_WORDS);
    act(() => heard().onend!());
    expect(button()).toHaveTextContent("Speak");
    expect(status()).toBe("");
    expect(box().value).toBe("edited again");
  });

  it("two phrases before the box is redrawn both arrive", () => {
    render(<Box />);
    press();
    act(() => {
      heard().hear("one");
      heard().hear("two");
    });
    expect(box().value).toBe("one two");
  });

  it("a phrase that does not fit is not added and not cut: it is shown, and listening ends", () => {
    render(<Box max={10} start="12345" />);
    press();
    act(() => heard().hear("6789 and more"));
    expect(box().value).toBe("12345");
    expect(status()).toBe("The box holds 10 characters, so this wasn't added: “6789 and more”");
    expect(heard().log).toEqual(["start", "abort"]);
    expect(button()).toHaveTextContent("Speak");
    press();
    expect(status()).toBe(LISTENING_WORDS);
  });

  it.each(Object.entries({ "not-allowed": PROBLEM_WORDS.denied, "audio-capture": PROBLEM_WORDS.no_microphone, network: PROBLEM_WORDS.network, "no-speech": PROBLEM_WORDS.nothing }))("%s is said, and what was typed stays", (error, words) => {
    render(<Box start="typed" />);
    press();
    act(() => {
      heard().onerror!({ error });
      heard().onend!();
    });
    expect(status()).toBe(words);
    expect(box().value).toBe("typed");
    expect(button()).toBeEnabled();
  });

  it("told to stop: the microphone is cut and the button waits", () => {
    const view = render(<Box />);
    press();
    view.rerender(<Box stop />);
    expect(heard().log).toEqual(["start", "abort"]);
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("Speak");
    expect(status()).toBe("");
  });
});
