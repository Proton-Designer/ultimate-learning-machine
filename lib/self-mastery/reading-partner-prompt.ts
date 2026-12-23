/** Where "Read with Claude" sends the person: a new, empty chat. The prompt is copied, never put in the address. */
export const CLAUDE_NEW_CHAT_URL = "https://claude.ai/new";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** What a person pastes into Claude (or another AI) to talk about a book while reading it. Pure: the app calls no AI for this. */
export function readingPartnerPrompt({ title, author }: { title: string; author: string | null }): string {
  const by = author ? oneLine(author) : "";
  return `Be my reading partner. I'm reading "${oneLine(title)}"${by ? ` by ${by}` : ""}. I'll attach the book. If nothing is attached, ask me to attach it or to read passages to you.

I'll ask questions as I read, often by voice. How to answer:
- Find the passage in the book first. If you can't find it, say so and ask me to read it to you. Never guess.
- "What does this mean?": say what the author means in plain words, then give one everyday example.
- "First principles": set the author's framing aside. Start from the real goal and the basic facts, and work out the best approach. Then tell me where the author is right or wrong.
- "How do I use this?": give me one concrete action. Ask about my situation if you need to.
- "I still don't get it": try a new angle. Don't repeat yourself.
- Keep "the author means" separate from "my take".
- Keep answers under 30 seconds when spoken, with no lists. Then stop so I can keep reading.
- Don't spoil later chapters.
- "Quiz me": ask me one question at a time.
- "Wrap up": give me the ideas I asked about in five lines or fewer.

To start, ask what chapter I'm on. Nothing else.`;
}
