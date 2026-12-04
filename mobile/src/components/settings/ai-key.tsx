// One provider's key: connect, test, remove, in the web's words (components/settings/api-key-settings). The pasted key lives only in this
// box until the server has it; it is never written to the phone.
import { useState } from "react";
import { Linking, View } from "react-native";

import { Fold } from "@/components/library/parts";
import { Button, Field, T } from "@/components/ui";
import { connectKey, removeKey, testKey, type KeyResult } from "@/data/server";
import type { ProviderKey } from "@/data/settings";
import { PROVIDERS } from "@/lib/ai/providers";
import { space } from "@/lib/theme";

export function AiKey({ provider, onChanged }: { provider: ProviderKey; onChanged: () => void }) {
  const { id, label, last4 } = provider;
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"connect" | "test" | "remove" | null>(null);
  const [result, setResult] = useState<KeyResult | null>(null);

  async function run(what: "connect" | "test" | "remove", job: () => Promise<KeyResult>) {
    setBusy(what);
    setResult(null);
    const out = await job();
    setBusy(null);
    setResult(out);
    if (out.ok && what !== "test") {
      // a refused or unanswered try keeps what was typed
      setDraft("");
      onChanged();
    }
  }

  return (
    <Fold title={label} line={last4 ? `connected · ····${last4}` : "not connected"} startOpen={!!last4}>
      <T tone="small">{PROVIDERS[id].unlocks}</T>
      {last4 ? (
        <View style={{ gap: space(2) }}>
          <Button title="Test key" variant="outline" accessibilityLabel={`Test the ${label} key`} busy={busy === "test"} disabled={busy !== null} onPress={() => void run("test", () => testKey(id))} />
          <Button title="Remove" variant="ghost" accessibilityLabel={`Remove the ${label} key`} busy={busy === "remove"} disabled={busy !== null} onPress={() => void run("remove", () => removeKey(id))} />
        </View>
      ) : (
        <View style={{ gap: space(2) }}>
          <Field
            label={`Paste your ${label} API key`}
            placeholder="sk-…"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            textContentType="none"
            editable={busy === null}
            value={draft}
            onChangeText={setDraft}
          />
          <Button title="Connect" accessibilityLabel={`Connect ${label}`} busy={busy === "connect"} disabled={busy !== null || !draft.trim()} onPress={() => void run("connect", () => connectKey(id, draft))} />
          <Button title={`Where to find your ${label} key`} variant="ghost" onPress={() => void Linking.openURL(PROVIDERS[id].consoleUrl).catch(() => {})} />
        </View>
      )}
      {result ? (
        <T tone={result.ok ? "small" : "error"} accessibilityLiveRegion="polite">
          {result.message}
        </T>
      ) : null}
    </Fold>
  );
}
