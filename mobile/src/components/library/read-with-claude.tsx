import { useState } from "react";
import { Linking, Share } from "react-native";

import { Fold } from "@/components/library/parts";
import { Button, T } from "@/components/ui";
import { CLAUDE_NEW_CHAT_URL, readingPartnerPrompt } from "@/lib/self-mastery/reading-partner-prompt";

/**
 * The web's "Read with Claude": the same prompt, handed over by the phone's own share sheet (which has Copy), so no clipboard package and no new
 * build of the app is needed. The app sends nothing to any AI and uses no key.
 */
export function ReadWithClaude({ title, author }: { title: string; author: string | null }) {
  const [problem, setProblem] = useState<string | null>(null);
  const prompt = readingPartnerPrompt({ title, author });

  function run(work: Promise<unknown>, failed: string) {
    setProblem(null);
    work.catch(() => setProblem(failed));
  }

  return (
    <Fold title="Read with Claude" line="Ask questions out loud while you read. This uses your own Claude account.">
      <T tone="muted">1. Get the prompt, and choose Copy.</T>
      <Button title="Get the prompt" variant="outline" onPress={() => run(Share.share({ message: prompt }), "The prompt couldn't be shared. Press and hold the text below to copy it.")} />
      <T tone="muted">2. Open Claude, paste the prompt, attach your copy of the book, then send.</T>
      <Button title="Open Claude" onPress={() => run(Linking.openURL(CLAUDE_NEW_CHAT_URL), "Claude couldn't be opened. Open it yourself and paste the prompt.")} />
      <T tone="muted">3. Switch to voice, then come back here to read. If your phone has split screen, keep both open. If voice can&apos;t find a passage, read it out loud.</T>
      {problem ? (
        <>
          <T tone="error" accessibilityRole="alert">
            {problem}
          </T>
          <T tone="small" selectable>
            {prompt}
          </T>
        </>
      ) : null}
    </Fold>
  );
}
