import { blockSlotOf, type DocWords } from "@/lib/reader/doc-words";

const MAX_WORDS = 14;

/** The words on screen while `word` is read: a piece of its own paragraph, ended at a sentence's end or after MAX_WORDS. */
export function captionAt(doc: DocWords, word: number): string {
  const slot = blockSlotOf(doc, word);
  const from = doc.blockStarts[slot] ?? 0;
  const to = doc.blockStarts[slot + 1] ?? doc.words.length;
  let start = from;
  for (let i = from; i < to; i++) {
    const last = i === to - 1 || /[.!?]["”'’)]*$/.test(doc.words[i]!) || i - start + 1 >= MAX_WORDS;
    if (!last) continue;
    if (word <= i) return doc.words.slice(start, i + 1).join(" ");
    start = i + 1;
  }
  return "";
}

/** Simple moving pictures with the words being read (card F23): drawn by the browser, nothing is downloaded or paid for. Still when the person asked for less motion. */
export function WatchCaptions({ doc, word, title, speaker, moving }: { doc: DocWords; word: number; title: string; speaker?: string; moving: boolean }) {
  // the colors follow the place in the text, so each piece looks a little different
  const hue = (word * 7) % 360;
  return (
    <div className="relative flex aspect-video w-full min-w-0 flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl bg-neutral-950 p-5 text-center text-white" data-testid="watch">
      <div aria-hidden className={`absolute -left-1/4 top-0 size-2/3 rounded-full opacity-50 blur-3xl transition-colors duration-1000 ${moving ? "motion-safe:animate-pulse" : ""}`} style={{ backgroundColor: `hsl(${hue} 70% 45%)` }} />
      <div aria-hidden className={`absolute -right-1/4 bottom-0 size-2/3 rounded-full opacity-50 blur-3xl transition-colors duration-1000 ${moving ? "motion-safe:animate-pulse" : ""}`} style={{ backgroundColor: `hsl(${(hue + 120) % 360} 70% 40%)` }} />
      <p className="relative max-w-full text-xs opacity-80 [overflow-wrap:anywhere]">{title}</p>
      {speaker ? <p className="relative text-xs font-semibold opacity-90">{speaker}</p> : null}
      <p className="relative max-w-full text-lg font-semibold leading-snug [overflow-wrap:anywhere] sm:text-2xl" data-testid="caption">
        {captionAt(doc, word)}
      </p>
    </div>
  );
}
