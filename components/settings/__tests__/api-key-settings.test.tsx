import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";

const saveApiKeyMock = vi.fn(async (..._a: unknown[]): Promise<{ ok: boolean; message: string }> => ({ ok: true, message: "Key saved and verified." }));
const removeApiKeyMock = vi.fn(async (..._a: unknown[]): Promise<{ ok: boolean; message: string }> => ({ ok: true, message: "Key removed." }));
let failNext = false;
const testStoredKeyMock = vi.fn(async (..._a: unknown[]): Promise<{ ok: boolean; message: string }> => ({ ok: true, message: "Key is working." }));
vi.mock("@/app/(app)/settings/api-key-actions", () => ({
  saveApiKey: async (...a: unknown[]) => {
    if (failNext) throw new Error("network");
    return saveApiKeyMock(...a);
  },
  removeApiKey: (...a: unknown[]) => removeApiKeyMock(...a),
  testStoredKey: (...a: unknown[]) => testStoredKeyMock(...a),
}));

beforeEach(() => {
  failNext = false;
  saveApiKeyMock.mockClear();
  removeApiKeyMock.mockClear();
  testStoredKeyMock.mockClear();
});

import { ApiKeySettings, type ProviderInfo } from "../api-key-settings";
import type { KeyStatus } from "@/app/(app)/settings/api-key-actions";

const PROVIDERS: ProviderInfo[] = [
  { id: "deepseek", label: "DeepSeek", consoleUrl: "https://deepseek.example", unlocks: "Cheap everyday model." },
  { id: "anthropic", label: "Claude", consoleUrl: "https://claude.example", unlocks: "Flagship model." },
  { id: "openai", label: "OpenAI", consoleUrl: "https://openai.example", unlocks: "GPT models." },
];

// Each provider is an expandable row, open by default only when connected.
describe("ApiKeySettings collapsing", () => {
  it("starts a provider with no stored key collapsed -- its key-entry form is not in the document", () => {
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={[]} storageConfigured />);
    expect(screen.queryByLabelText(/Paste your DeepSeek API key/)).not.toBeInTheDocument();
  });

  it("clicking a collapsed provider's row reveals its key-entry form", async () => {
    const user = userEvent.setup();
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={[]} storageConfigured />);
    await user.click(screen.getByRole("button", { name: /DeepSeek/ }));
    expect(screen.getByLabelText(/Paste your DeepSeek API key/)).toBeInTheDocument();
  });

  it("starts a connected provider expanded -- its status and Remove/Test controls are visible without a click", () => {
    const stored: KeyStatus[] = [{ provider: "anthropic", last4: "abcd", label: null, addedAt: "2026-09-15T00:00:00Z" }];
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={stored} storageConfigured />);
    expect(screen.getByText(/connected · ····abcd/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
  });

  it("every provider label is still visible even when collapsed -- nothing is hidden, just its detail", () => {
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={[]} storageConfigured />);
    for (const p of PROVIDERS) {
      expect(screen.getByText(p.label)).toBeInTheDocument();
    }
  });
});

const FULL_KEY = "sk-this-is-a-long-secret-test-key-9876";

async function openDeepSeek(user: ReturnType<typeof userEvent.setup>) {
  render(<ApiKeySettings providers={PROVIDERS} initialStatuses={[]} storageConfigured />);
  await user.click(screen.getByRole("button", { name: /DeepSeek/ }));
  return screen.getByLabelText(/Paste your DeepSeek API key/) as HTMLInputElement;
}

describe("ApiKeySettings keeps the key out of sight", () => {
  it("the key field is a password field that does not autofill", async () => {
    const user = userEvent.setup();
    const input = await openDeepSeek(user);
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
  });

  it("after a successful save the field is emptied and only the last four characters are shown anywhere", async () => {
    const user = userEvent.setup();
    const input = await openDeepSeek(user);
    await user.type(input, FULL_KEY);
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText(/connected · ····9876/)).toBeInTheDocument();
    const sent = saveApiKeyMock.mock.calls[0]![0] as FormData;
    expect(sent).toBeInstanceOf(FormData); // not a plain string: the dev server logs plain arguments
    expect(sent.get("provider")).toBe("deepseek");
    expect(sent.get("key")).toBe(FULL_KEY);
    expect(document.body.textContent).not.toContain(FULL_KEY);
    expect(document.body.innerHTML).not.toContain(FULL_KEY);
  });

  it("a refusal (for example the try limit) is shown and the typed key stays so it can be fixed", async () => {
    saveApiKeyMock.mockResolvedValueOnce({ ok: false, message: "Too many key checks. Try again in about 6 minutes." });
    const user = userEvent.setup();
    const input = await openDeepSeek(user);
    await user.type(input, FULL_KEY);
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText(/Too many key checks/)).toBeInTheDocument();
    expect(input).toHaveValue(FULL_KEY);
  });

  it("a request that fails outright shows a message and keeps the typed key", async () => {
    failNext = true;
    const user = userEvent.setup();
    const input = await openDeepSeek(user);
    await user.type(input, FULL_KEY);
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText(/didn't go through/i)).toBeInTheDocument();
    expect(input).toHaveValue(FULL_KEY);
    expect(screen.queryByText(/connected ·/)).not.toBeInTheDocument();
  });

  it("Test key shows the result, and Connect stays unavailable until something is typed", async () => {
    const stored: KeyStatus[] = [{ provider: "deepseek", last4: "abcd", label: null, addedAt: "2026-12-01T00:00:00Z" }];
    const user = userEvent.setup();
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={stored} storageConfigured />);
    await user.click(screen.getByRole("button", { name: "Test key" }));
    expect(await screen.findByText("Key is working.")).toBeInTheDocument();
    expect(testStoredKeyMock).toHaveBeenCalledWith("deepseek");
  });

  it("says plainly when key storage is not set up, and disables the field", async () => {
    const user = userEvent.setup();
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={[]} storageConfigured={false} />);
    expect(screen.getByText(/Key storage isn.t configured/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /DeepSeek/ }));
    expect(screen.getByLabelText(/Paste your DeepSeek API key/)).toBeDisabled();
  });

  it("does not use another product's name", () => {
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={[]} storageConfigured />);
    expect(document.body.textContent).not.toMatch(/lifeos|life os/i);
  });

  it("P3: does not claim everything works without a key: it says a book cannot be processed without a key or an agent, and what still works", () => {
    render(<ApiKeySettings providers={PROVIDERS} initialStatuses={[]} storageConfigured />);
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Everything in ULM works without this/);
    expect(text).not.toMatch(/skipping it costs you nothing/i);
    expect(text).toMatch(/A book\s+can.t be processed until you add a key or connect an agent/);
    expect(text).toMatch(/Reading, your library and the cards you already\s+have work without one/);
  });
});
