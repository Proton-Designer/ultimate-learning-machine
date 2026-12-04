// The phone's JavaScript engine has no Intl.Segmenter, and the web's feed cuts long cards at a sentence with it. This covers sentences only: one ends
// at . ! or ? (with any closing quote or bracket) before a space, unless a small letter follows ("e.g. this"), and at a line break. Like the real one,
// each piece keeps its trailing spaces, so the pieces joined are the text. Import it before any web module that makes a segmenter.
const SENTENCE = /[^]*?(?:(?:[.!?]+["'”’)\]]*(?:[^\S\n]*\n|[^\S\n]+(?![\s\p{Ll}])|[^\S\n]*$))|(?:[。！？]+[”’」』）]*[^\S\n]*\n?)|\n|$)/gu;

export const sentencePieces = (text: string): string[] => (text.match(SENTENCE) ?? []).filter((piece) => piece !== "");

class SentenceSegmenter {
  segment(text: string) {
    let index = 0;
    return sentencePieces(text).map((segment) => ({ segment, index: (index += segment.length) - segment.length, input: text }));
  }
}

const intl = ((globalThis as { Intl?: object }).Intl ?? ((globalThis as { Intl?: object }).Intl = {})) as { Segmenter?: unknown };
if (typeof intl.Segmenter !== "function") intl.Segmenter = SentenceSegmenter;
