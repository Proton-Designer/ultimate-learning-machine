"use client";

import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import {
  BACK_ZONE,
  bookSections,
  firstIndexWhere,
  minutesLeftInChapter,
  pageCountFor,
  pageOfX,
  sectionIndexAt,
  turnPage,
  wordCharOffset,
} from "@/lib/reader/book";
import { blockSlotOf, type DocWords } from "@/lib/reader/doc-words";
import { rangesByBlock, segmentBlock, type WordRange } from "@/lib/reader/highlights";
import { percentRead } from "@/lib/reader/rsvp";
import type { BookLayout, ReaderBlock, ReaderChapter, ReaderDoc } from "@/lib/reader/types";
import { cn } from "@/lib/utils";
import { bookFont } from "./book-font";

// Book mode: the text as a printed book shows it. No current word, no clock; the position is the first word on screen,
// reported to the app as the reader turns pages or stops scrolling, so it is saved and synced like every other mode.

/** Space between page columns. Never seen: the clip box is exactly one column wide. */
const GAP = 48;
const SWIPE_PX = 40;
const MARK_CLASS = "rounded-sm bg-[color-mix(in_srgb,var(--reader-focal)_28%,transparent)] text-inherit";
const FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--reader-focal)]";

export interface BookViewHandle {
  /** One page (Pages) or one screen (Scroll) forward or back. */
  turn(dir: 1 | -1): void;
}

interface BookViewProps {
  doc: ReaderDoc;
  dw: DocWords;
  /** The saved / current position (a global word index). */
  index: number;
  layout: BookLayout;
  fontScale: number;
  highlights?: readonly WordRange[];
  /** The first word on screen changed because the reader moved (never on a resize or font change). */
  onPosition: (wordIndex: number) => void;
  ref?: Ref<BookViewHandle>;
}

const BookBlock = memo(function BookBlock({
  block,
  blockId,
  firstWord,
  ranges,
  indent,
  lazy,
}: {
  block: ReaderBlock;
  blockId: number;
  firstWord: number;
  ranges: readonly WordRange[];
  indent: boolean;
  lazy: boolean;
}) {
  const Tag = block.kind === "h" ? "h2" : "p";
  return (
    <Tag
      data-block={blockId}
      data-first-word={firstWord}
      className={
        block.kind === "h"
          ? "mt-[1.6em] mb-[0.8em] text-[1.25em] font-semibold leading-snug [break-after:avoid] [break-inside:avoid] first:mt-0"
          : cn("m-0", indent && "indent-[1.5em]")
      }
      style={lazy ? { contentVisibility: "auto", containIntrinsicSize: "auto 6rem" } : undefined}
    >
      {ranges.length === 0
        ? block.text
        : segmentBlock(block.text, firstWord, ranges).map((run, i) =>
            run.marked ? (
              <mark key={i} data-highlight className={MARK_CLASS}>
                {run.text}
              </mark>
            ) : (
              run.text
            )
          )}
    </Tag>
  );
});

/** Box of a word's first letter, found by its character offset in the block's text nodes; null where layout is unknown. */
function wordBox(root: HTMLElement, doc: ReaderDoc, dw: DocWords, w: number): DOMRect | null {
  if (dw.blockStarts.length === 0) return null;
  const slot = blockSlotOf(dw, w);
  const id = dw.blockIds[slot];
  const el = root.querySelector<HTMLElement>(`[data-block="${id}"]`);
  if (!el) return null;
  let left = wordCharOffset(doc.blocks[id].text, w - dw.blockStarts[slot]);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (left < len) {
      const r = document.createRange();
      r.setStart(n, left);
      r.setEnd(n, left + 1);
      if (typeof r.getClientRects !== "function") return null;
      const rects = r.getClientRects();
      return rects.length > 0 ? rects[0] : null;
    }
    left -= len;
  }
  return null;
}

/** Blocks to render with their paragraph indent: none on the first paragraph of a run or after a heading, like print. */
function useBlocks(doc: ReaderDoc, dw: DocWords, from: number, to: number) {
  return useMemo(() => {
    const out: { id: number; first: number; indent: boolean }[] = [];
    let prev: ReaderBlock | null = null;
    for (let slot = 0; slot < dw.blockIds.length; slot++) {
      const id = dw.blockIds[slot];
      if (id < from || id >= to) continue;
      const block = doc.blocks[id];
      out.push({ id, first: dw.blockStarts[slot], indent: block.kind === "p" && prev?.kind === "p" });
      prev = block;
    }
    return out;
  }, [doc, dw, from, to]);
}

export function BookView(props: BookViewProps) {
  return props.layout === "scroll" ? <ScrollBook {...props} /> : <PagedBook {...props} />;
}

function articleClass() {
  return cn(bookFont.className, "leading-[1.65] [overflow-wrap:anywhere] [hyphens:auto] text-[var(--reader-fg)]");
}

function PagedBook({ doc, dw, index, fontScale, highlights = [], onPosition, ref }: BookViewProps) {
  const sections = useMemo(() => bookSections(doc, dw), [doc, dw]);
  const ranges = useMemo(() => rangesByBlock(dw, highlights), [dw, highlights]);
  const clipRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  // `anchor` is the word the page is pinned to: a resize or a font change re-finds its page instead of drifting.
  const anchor = useRef(index);
  const reported = useRef(index);
  // What the next layout should show: a word's page, or a page number once a new section has been laid out.
  const target = useRef<{ word: number } | { page: number | "last" }>({ word: index });
  const [section, setSection] = useState(() => sectionIndexAt(sections, index));
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // Bumped when the layout must be measured again without a size change: fonts arrived, or a jump inside this section.
  const [relayout, setRelayout] = useState(0);

  const sec = sections[Math.min(section, sections.length - 1)];
  const blocks = useBlocks(doc, dw, sec?.startBlock ?? 0, sec?.endBlock ?? 0);

  function report(w: number) {
    anchor.current = w;
    reported.current = w;
    onPosition(w);
  }
  function pageOfWord(w: number): number {
    const art = articleRef.current;
    const box = art ? wordBox(art, doc, dw, w) : null;
    if (!art || !box) return 0;
    return pageOfX(box.left - art.getBoundingClientRect().left, size.w, GAP);
  }
  function firstWordOnPage(p: number): number {
    if (!sec) return 0;
    if (p <= 0) return sec.firstWord;
    return Math.min(sec.endWord - 1, firstIndexWhere(sec.firstWord, sec.endWord, (w) => pageOfWord(w) >= p));
  }

  useLayoutEffect(() => {
    const el = clipRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const w = Math.floor(r.width);
      const h = Math.floor(r.height);
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The web font swaps in after the first layout and changes every line break.
  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts) return;
    let alive = true;
    const bump = () => {
      if (alive) setRelayout((n) => n + 1);
    };
    void fonts.ready?.then(bump);
    fonts.addEventListener?.("loadingdone", bump);
    return () => {
      alive = false;
      fonts.removeEventListener?.("loadingdone", bump);
    };
  }, []);

  // Measure the laid-out section: how many pages, and which one to show.
  useLayoutEffect(() => {
    const art = articleRef.current;
    if (!art) return;
    const last = art.lastElementChild;
    const extent = last ? last.getBoundingClientRect().right - art.getBoundingClientRect().left : 0;
    const count = pageCountFor(extent, size.w, GAP);
    const t = target.current;
    const want = "word" in t ? pageOfWord(t.word) : t.page === "last" ? count - 1 : t.page;
    const p = Math.max(0, Math.min(count - 1, want));
    // The page count only exists after layout, hence state set here.
    setPageCount(count);
    setPage(p);
    if (!("word" in t)) report(firstWordOnPage(p));
    target.current = { word: anchor.current };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, size.w, size.h, fontScale, relayout]);

  // A jump from outside (chapter list, another mode's place): show the page holding that word.
  useEffect(() => {
    if (index === reported.current) return;
    reported.current = index;
    anchor.current = index;
    target.current = { word: index };
    const s = sectionIndexAt(sections, index);
    /* eslint-disable react-hooks/set-state-in-effect -- following a position set elsewhere */
    if (s !== section) setSection(s);
    else setRelayout((n) => n + 1);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  function turn(dir: 1 | -1) {
    const t = turnPage({ section, page, pageCount }, sections.length, dir);
    if (!t) return;
    if (t.section === section && typeof t.page === "number") {
      setPage(t.page);
      report(firstWordOnPage(t.page));
    } else {
      target.current = { page: t.page };
      setSection(t.section);
    }
  }
  useImperativeHandle(ref, () => ({ turn }));

  // Swipe: a mostly-horizontal drag turns the page; the click a browser may still send after it is swallowed.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const swallowClickUntil = useRef(0);
  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    touch.current = t ? { x: t.clientX, y: t.clientY } : null;
  }
  function onTouchEnd(e: React.TouchEvent) {
    const start = touch.current;
    const t = e.changedTouches[0];
    touch.current = null;
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    swallowClickUntil.current = Date.now() + 500;
    turn(dx < 0 ? 1 : -1);
  }
  function tap(dir: 1 | -1) {
    if (Date.now() < swallowClickUntil.current) return;
    turn(dir);
  }

  const fontSize = `calc(1.125rem * ${fontScale})`;
  return (
    <div className="relative h-full" data-testid="book-view" data-layout="pages" data-page={page} data-page-count={pageCount}>
      {/* em-based measure: ~34em of text at the chosen size, 2rem of margin either side */}
      <div className="mx-auto h-full w-full max-w-[calc(34em+4rem)] px-8 pt-4 pb-3" style={{ fontSize }}>
        <div ref={clipRef} className="h-full w-full overflow-hidden" role="region" aria-label="Book text">
          <article
            ref={articleRef}
            className={articleClass()}
            style={{
              height: "100%",
              width: size.w > 0 ? `${size.w}px` : undefined,
              columnWidth: size.w > 0 ? `${size.w}px` : undefined,
              columnGap: `${GAP}px`,
              columnFill: "auto",
              transform: `translateX(${-page * (size.w + GAP)}px)`,
            }}
          >
            {blocks.map((b) => (
              <BookBlock key={b.id} block={doc.blocks[b.id]} blockId={b.id} firstWord={b.first} ranges={ranges.get(b.id)} indent={b.indent} lazy={false} />
            ))}
          </article>
        </div>
      </div>
      <div className="absolute inset-0 flex touch-manipulation" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <button type="button" aria-label="Previous page" onClick={() => tap(-1)} style={{ width: `${BACK_ZONE * 100}%` }} className={cn("h-full cursor-default", FOCUS)} />
        <button type="button" aria-label="Next page" onClick={() => tap(1)} className={cn("h-full flex-1 cursor-default", FOCUS)} />
      </div>
    </div>
  );
}

function ScrollBook({ doc, dw, index, fontScale, highlights = [], onPosition, ref }: BookViewProps) {
  const ranges = useMemo(() => rangesByBlock(dw, highlights), [dw, highlights]);
  const blocks = useBlocks(doc, dw, 0, doc.blocks.length);
  const rootRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const anchor = useRef(index);
  const reported = useRef(index);
  const programmaticUntil = useRef(0);
  // Until the reader scrolls, follow late layout (toolbar, font, lazily sized paragraphs) so the start word stays on top.
  const followLayout = useRef(true);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  function scrollToWord(w: number) {
    const root = rootRef.current;
    if (!root || dw.blockStarts.length === 0) return;
    programmaticUntil.current = Date.now() + 300;
    const el = root.querySelector<HTMLElement>(`[data-block="${dw.blockIds[blockSlotOf(dw, w)]}"]`);
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "start" });
    const box = wordBox(root, doc, dw, w);
    if (box) root.scrollTop += box.top - root.getBoundingClientRect().top - 8;
  }

  function firstVisibleWord(): number | null {
    const root = rootRef.current;
    if (!root) return null;
    const top = root.getBoundingClientRect().top + 2;
    const els = Array.from(root.querySelectorAll<HTMLElement>("[data-block]"));
    const i = firstIndexWhere(0, els.length, (k) => els[k].getBoundingClientRect().bottom > top);
    const el = els[i];
    if (!el) return null;
    const first = Number(el.dataset.firstWord);
    const slot = blockSlotOf(dw, first);
    const end = dw.blockStarts[slot + 1] ?? dw.words.length;
    return Math.min(end - 1, firstIndexWhere(first, end, (w) => (wordBox(root, doc, dw, w)?.bottom ?? Infinity) > top));
  }

  useLayoutEffect(() => {
    scrollToWord(anchor.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontScale]);

  useEffect(() => {
    const root = rootRef.current;
    const art = articleRef.current;
    if (!root || !art || typeof ResizeObserver === "undefined") return;
    // The window changing size always keeps the place; the text growing as paragraphs render only before the first scroll.
    const ro = new ResizeObserver((entries) => {
      if (entries.some((e) => e.target === root) || followLayout.current) scrollToWord(anchor.current);
    });
    ro.observe(root);
    ro.observe(art);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (index === reported.current) return;
    reported.current = index;
    anchor.current = index;
    followLayout.current = true;
    scrollToWord(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  useEffect(() => () => {
    if (settle.current) clearTimeout(settle.current);
  }, []);

  function onScroll() {
    if (Date.now() < programmaticUntil.current) return;
    followLayout.current = false;
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const w = firstVisibleWord();
      if (w === null || w === reported.current) return;
      anchor.current = w;
      reported.current = w;
      onPosition(w);
    }, 200);
  }

  useImperativeHandle(ref, () => ({
    turn(dir: 1 | -1) {
      const root = rootRef.current;
      if (root) root.scrollTop += dir * Math.round(root.clientHeight * 0.9);
    },
  }));

  return (
    <div
      ref={rootRef}
      onScroll={onScroll}
      data-testid="book-view"
      data-layout="scroll"
      // Focusable so the keyboard can scroll it; labelled so it is announced as the book text.
      tabIndex={0}
      role="region"
      aria-label="Book text"
      className={cn("h-full overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]", FOCUS)}
    >
      <article
        ref={articleRef}
        className={cn(articleClass(), "mx-auto max-w-[calc(34em+4rem)] select-text px-8 pt-4 pb-16")}
        style={{ fontSize: `calc(1.125rem * ${fontScale})` }}
      >
        {blocks.map((b) => (
          <BookBlock key={b.id} block={doc.blocks[b.id]} blockId={b.id} firstWord={b.first} ranges={ranges.get(b.id)} indent={b.indent} lazy />
        ))}
      </article>
    </div>
  );
}

/** Book mode's bottom line: a hairline of progress, how far into the book, and the time left in this chapter. */
export function BookFooter({
  totalWords,
  index,
  chapters,
  wpm,
}: {
  totalWords: number;
  index: number;
  chapters: Pick<ReaderChapter, "firstWord">[];
  /** Reading speed used for the estimate. */
  wpm: number;
}) {
  const pct = percentRead(totalWords, index);
  const left = minutesLeftInChapter(chapters, totalWords, index, wpm);
  const unit = chapters.length > 0 ? "chapter" : "book";
  return (
    <div data-testid="book-footer" className="px-6 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-xs text-[var(--reader-muted)]">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-1.5">
        <div
          role="progressbar"
          aria-label="Progress in book"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-valuetext={`${pct}% of the book`}
          className="h-0.5 w-full overflow-hidden rounded-full bg-[var(--reader-border)]"
        >
          <div className="h-full bg-[var(--reader-muted)]" style={{ width: `${pct}%` }} />
        </div>
        <div className="flex items-center justify-between gap-3 tabular-nums">
          <span data-testid="book-progress">{pct}% of the book</span>
          <span data-testid="book-time-left">{left === 0 ? `End of ${unit}` : `${left} min left in ${unit}`}</span>
        </div>
      </div>
    </div>
  );
}
