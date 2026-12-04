import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { buildDocWords, chapterIndexAt } from "../../../../lib/reader/doc-words";
import { backSentence, clampWpm, delayMs, forwardSentence, isParagraphEnd, minutesLeft, orpIndex, percentRead, WPM_STEP } from "../../../../lib/reader/rsvp";
import { READER_PALETTES, READER_THEME_LABEL, READER_THEMES } from "../../../../lib/reader/themes";
import type { ReaderBlock, ReaderSettings, ReaderTheme } from "../../../../lib/reader/types";
import { Button, Loading, Screen, T } from "@/components/ui";
import { loadReader, savePosition, saveReaderSettings, type ReaderStart } from "@/data/reader";
import { LISTEN, STOP_LISTENING, VOICE_STOPPED } from "@/data/words";
import { TOUCH } from "@/lib/theme";
import { useListening } from "@/lib/use-listening";

type Mode = "page" | "fast";
const SAVE_EVERY_MS = 10_000;
const FONT_MIN = 0.75;
const FONT_MAX = 2;

export default function ReaderScreen() {
  const { bookId } = useLocalSearchParams<{ bookId: string }>();
  const router = useRouter();
  const [start, setStart] = useState<ReaderStart | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void loadReader(String(bookId)).then((r) => {
      if (!alive) return;
      if (r.ok) setStart(r.value);
      else setError(r.message);
    });
    return () => {
      alive = false;
    };
  }, [bookId]);

  if (error)
    return (
      <Screen edges={["top", "bottom"]}>
        <T tone="error">{error}</T>
        <Button title="Back to library" variant="outline" onPress={() => router.back()} />
      </Screen>
    );
  if (!start)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (!start.doc)
    return (
      <Screen edges={["top", "bottom"]}>
        <T tone="heading">{start.book.title}</T>
        <T tone="muted">{"This book isn't ready to read yet. Try again in a minute."}</T>
        <Button title="Back to library" variant="outline" onPress={() => router.back()} />
      </Screen>
    );
  return <Reader start={start} onBack={() => router.back()} />;
}

function Reader({ start, onBack }: { start: ReaderStart; onBack: () => void }) {
  const doc = start.doc!;
  const dw = useMemo(() => buildDocWords(doc), [doc]);
  const total = dw.words.length;
  const [settings, setSettings] = useState<ReaderSettings>(start.settings);
  const [mode, setMode] = useState<Mode>("page");
  const [index, setIndex] = useState(() => Math.min(start.wordIndex, Math.max(0, total - 1)));
  const [playing, setPlaying] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const pal = READER_PALETTES[settings.theme];

  // The bookmark: saved every few seconds while it moves, and when the app goes to the background or the reader closes.
  const indexRef = useRef(index);
  const savedRef = useRef(start.wordIndex);
  const wpmRef = useRef(settings.wpm);
  useEffect(() => {
    indexRef.current = index;
    wpmRef.current = settings.wpm;
  }, [index, settings.wpm]);
  const flush = useCallback(() => {
    if (indexRef.current === savedRef.current) return;
    const at = indexRef.current;
    void savePosition(start.book.id, at, wpmRef.current).then((ok) => {
      if (ok) savedRef.current = at;
    });
  }, [start]);
  useEffect(() => {
    const t = setInterval(flush, SAVE_EVERY_MS);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") return;
      // leaving the app stops fast reading and saves the place
      setPlaying(false);
      flush();
    });
    return () => {
      clearInterval(t);
      sub.remove();
      flush();
    };
  }, [flush]);

  const voice = useListening(
    dw,
    settings,
    (i) => {
      indexRef.current = i;
      setIndex(i);
    },
    flush,
  );
  const toggleListening = () => {
    if (voice.listening) return voice.stop();
    setPlaying(false);
    voice.speakFrom(index);
  };
  // a move the person makes while listening is spoken from there
  const moveTo = (i: number) => (voice.listening ? voice.speakFrom(i) : setIndex(i));
  const running = voice.listening ? voice.speaking : playing;
  const toggleRunning = () => {
    if (!voice.listening) return setPlaying((p) => !p);
    if (voice.speaking) voice.pause();
    else voice.speakFrom(index);
  };

  // Fast mode: one word at a time, timed like the web (lib/reader/rsvp delayMs).
  useEffect(() => {
    if (mode !== "fast" || !playing || voice.listening) return;
    // the last word stays on screen for its time, then playing stops
    const last = index >= total - 1;
    const t = setTimeout(
      () => (last ? setPlaying(false) : setIndex((i) => Math.min(total - 1, i + 1))),
      delayMs(dw.words[index] ?? "", settings.wpm, { paragraphEnd: isParagraphEnd(dw, index) }),
    );
    return () => clearTimeout(t);
  }, [mode, playing, voice.listening, index, total, dw, settings.wpm]);

  const change = (patch: Partial<ReaderSettings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    void saveReaderSettings(patch);
  };

  const chapter = chapterIndexAt(doc.chapters, index);
  const footer = `${percentRead(total, index)}% · ~${minutesLeft(total, index, settings.wpm)} min left`;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: pal.bg }} edges={["top", "bottom"]}>
      <View style={[s.bar, { borderColor: pal.border }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to library" onPress={onBack} style={s.iconBtn}>
          <Text style={{ color: pal.fg, fontSize: 22 }}>‹</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: pal.fg, fontWeight: "600", fontSize: 15 }}>
            {doc.title}
          </Text>
          {chapter >= 0 ? (
            <Text numberOfLines={1} style={{ color: pal.muted, fontSize: 12 }}>
              {doc.chapters[chapter].title}
            </Text>
          ) : null}
        </View>
        <Segmented
          pal={pal}
          value={mode}
          options={[
            ["page", "Page"],
            ["fast", "Fast"],
          ]}
          onChange={(m) => {
            setPlaying(false);
            setMode(m as Mode);
          }}
        />
        <Pressable accessibilityRole="button" accessibilityLabel="Reader settings" onPress={() => setShowSettings(true)} style={s.iconBtn}>
          <Text style={{ color: pal.fg, fontSize: 18 }}>Aa</Text>
        </Pressable>
      </View>

      {mode === "page" ? (
        <PageView blocks={doc.blocks} startWord={index} fontScale={settings.fontScale} pal={pal} onWord={setIndex} spoken={voice.listening ? index : null} onPick={(i) => voice.speakFrom(i)} />
      ) : (
        <FastView word={dw.words[index] ?? ""} focal={settings.focalLines} fontScale={settings.fontScale} pal={pal} />
      )}

      <View style={[s.footer, { borderColor: pal.border }]}>
        <Text style={{ color: pal.muted, fontSize: 13 }}>{footer}</Text>
        {voice.failed ? (
          <Text accessibilityRole="alert" style={{ color: pal.fg, fontSize: 13 }}>
            {VOICE_STOPPED}
          </Text>
        ) : null}
        {mode === "fast" || voice.listening ? (
          <View style={s.controls}>
            <Ctl pal={pal} label="Back one sentence" text="⏮" onPress={() => moveTo(backSentence(dw, index))} />
            <Ctl pal={pal} big label={running ? "Pause" : "Play"} text={running ? "❚❚" : "▶"} onPress={toggleRunning} />
            <Ctl pal={pal} label="Forward one sentence" text="⏭" onPress={() => moveTo(forwardSentence(dw, index))} />
            {/* the speed stays together when the row wraps */}
            <View style={s.speed}>
              <Ctl pal={pal} label="Slower" text="−" onPress={() => change({ wpm: clampWpm(settings.wpm - WPM_STEP) })} />
              <Text accessibilityLiveRegion="polite" style={{ color: pal.fg, minWidth: 70, textAlign: "center" }}>
                {settings.wpm} wpm
              </Text>
              <Ctl pal={pal} label="Faster" text="+" onPress={() => change({ wpm: clampWpm(settings.wpm + WPM_STEP) })} />
            </View>
          </View>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityState={{ selected: voice.listening }} onPress={toggleListening} style={[s.listen, { borderColor: voice.listening ? pal.focal : pal.border }]}>
          <Text style={{ color: pal.fg, fontSize: 15, fontWeight: "500" }}>{voice.listening ? STOP_LISTENING : LISTEN}</Text>
        </Pressable>
      </View>

      <Modal visible={showSettings} transparent animationType="slide" onRequestClose={() => setShowSettings(false)}>
        <Pressable style={s.scrim} accessibilityLabel="Close reader settings" onPress={() => setShowSettings(false)} />
        <View style={[s.sheet, { backgroundColor: pal.surface, borderColor: pal.border }]}>
          <Text style={{ color: pal.fg, fontSize: 17, fontWeight: "600" }}>Reader settings</Text>
          <Row pal={pal} label="Speed" value={`${settings.wpm} words per minute`}>
            <Ctl pal={pal} label="Slower" text="−" onPress={() => change({ wpm: clampWpm(settings.wpm - WPM_STEP) })} />
            <Ctl pal={pal} label="Faster" text="+" onPress={() => change({ wpm: clampWpm(settings.wpm + WPM_STEP) })} />
          </Row>
          <Row pal={pal} label="Text size" value={`${Math.round(settings.fontScale * 100)}%`}>
            <Ctl pal={pal} label="Smaller text" text="A−" onPress={() => change({ fontScale: Math.max(FONT_MIN, Math.round((settings.fontScale - 0.1) * 100) / 100) })} />
            <Ctl pal={pal} label="Larger text" text="A+" onPress={() => change({ fontScale: Math.min(FONT_MAX, Math.round((settings.fontScale + 0.1) * 100) / 100) })} />
          </Row>
          <Text style={{ color: pal.fg, fontWeight: "500" }}>Theme</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {READER_THEMES.map((t: ReaderTheme) => {
              const p = READER_PALETTES[t];
              const on = t === settings.theme;
              return (
                <Pressable
                  key={t}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={() => change({ theme: t })}
                  style={[s.theme, { backgroundColor: p.bg, borderColor: on ? p.focal : p.border, borderWidth: on ? 2 : 1 }]}>
                  <Text style={{ color: p.fg }}>{READER_THEME_LABEL[t]}</Text>
                </Pressable>
              );
            })}
          </View>
          <Row pal={pal} label="Focus guide lines" value="Marks where your eyes should rest in fast mode.">
            <Ctl pal={pal} label={settings.focalLines ? "Turn focus guide lines off" : "Turn focus guide lines on"} text={settings.focalLines ? "On" : "Off"} onPress={() => change({ focalLines: !settings.focalLines })} />
          </Row>
          <Button title="Done" onPress={() => setShowSettings(false)} />
        </View>
      </Modal>
    </SafeAreaView>
  );
}

type Pal = (typeof READER_PALETTES)[ReaderTheme];

/**
 * Page mode: the whole book as paragraphs, opened at the bookmark. The bookmark follows the paragraph at the top of the screen. While listening
 * (`spoken` is the word being said) it is the other way round: the page follows the voice, its paragraph is marked, and a tap reads from a paragraph.
 * A plain scroll view (not a virtualised list): a list that opens partway draws nothing above the bookmark, so you couldn't scroll back.
 */
function PageView({ blocks, startWord, fontScale, pal, onWord, spoken, onPick }: { blocks: ReaderBlock[]; startWord: number; fontScale: number; pal: Pal; onWord: (i: number) => void; spoken: number | null; onPick: (i: number) => void }) {
  const target = useMemo(() => {
    let at = 0;
    for (let i = 0; i < blocks.length; i++) if (blocks[i].firstWord <= startWord) at = i;
    return at;
    // Only where the page opens; later moves come from scrolling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks]);
  const ref = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const tops = useRef<number[]>([]);
  // Until the page has jumped to the bookmark, scroll events are layout, not reading: they must not move the bookmark.
  const placed = useRef(target === 0);
  const size = 18 * fontScale;
  const said = useMemo(() => {
    if (spoken === null) return -1;
    let at = 0;
    for (let i = 0; i < blocks.length; i++) if (blocks[i].firstWord <= spoken) at = i;
    return at;
  }, [blocks, spoken]);
  useEffect(() => {
    const y = tops.current[said];
    if (said >= 0 && y !== undefined) ref.current?.scrollTo({ y: Math.max(0, y - 80), animated: true });
  }, [said]);

  const onScroll = (y: number) => {
    // while listening, looking around the page moves nothing
    if (!placed.current || spoken !== null) return;
    const t = tops.current;
    let at = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === undefined) continue;
      if (t[i] <= y + 8) at = i;
      else break;
    }
    onWord(blocks[at]?.firstWord ?? 0);
  };

  return (
    <ScrollView
      ref={ref}
      scrollEventThrottle={250}
      onScroll={(e) => onScroll(e.nativeEvent.contentOffset.y)}
      contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 16 }}>
      {blocks.map((item, i) => (
        <Text
          key={i}
          onPress={spoken === null ? undefined : () => onPick(item.firstWord)}
          accessibilityState={{ selected: i === said }}
          onLayout={(e) => {
            tops.current[i] = e.nativeEvent.layout.y;
            if (!placed.current && i === target) {
              ref.current?.scrollTo({ y: e.nativeEvent.layout.y, animated: false });
              // let the jump land before scroll events count as reading
              setTimeout(() => (placed.current = true), 300);
            }
          }}
          style={{ backgroundColor: i === said ? pal.surface : "transparent", color: pal.fg, marginBottom: 14, fontSize: item.kind === "h" ? size * 1.25 : size, lineHeight: (item.kind === "h" ? size * 1.25 : size) * 1.55, fontWeight: item.kind === "h" ? "600" : "400" }}>
          {item.text}
        </Text>
      ))}
    </ScrollView>
  );
}

/** Fast mode: one word, its focal letter in colour (lib/reader/rsvp orpIndex), lined up on the guide marks. */
function FastView({ word, focal, fontScale, pal }: { word: string; focal: boolean; fontScale: number; pal: Pal }) {
  const at = orpIndex(word);
  const ch = Array.from(word.slice(at))[0] ?? "";
  const before = word.slice(0, at);
  const after = word.slice(at + ch.length);
  // The word must fit at any text size on any phone: each half gets half the screen (less the padding), and a letter is about
  // 0.6 of the font size wide, so the size comes from the longer half. Both halves use the same size, so the focal letter stays put.
  const { width } = useWindowDimensions();
  const side = Math.max(Array.from(before).length, Array.from(after).length, 1);
  const size = Math.min(40 * fontScale, ((width - 24) / 2 - 24) / (side * 0.6));
  return (
    <View style={s.fast} accessibilityLiveRegion="polite" accessibilityLabel={word}>
      {focal ? <View style={[s.guide, { backgroundColor: pal.border }]} /> : null}
      <View style={{ flexDirection: "row", alignItems: "baseline" }}>
        <Text style={{ flex: 1, textAlign: "right", color: pal.fg, fontSize: size }} numberOfLines={1}>
          {before}
        </Text>
        <Text style={{ color: pal.focal, fontSize: size, fontWeight: "600" }}>{ch}</Text>
        <Text style={{ flex: 1, textAlign: "left", color: pal.fg, fontSize: size }} numberOfLines={1}>
          {after}
        </Text>
      </View>
      {focal ? <View style={[s.guide, { backgroundColor: pal.border }]} /> : null}
    </View>
  );
}

function Segmented({ value, options, onChange, pal }: { value: string; options: [string, string][]; onChange: (v: string) => void; pal: Pal }) {
  return (
    <View style={[s.seg, { borderColor: pal.border }]}>
      {options.map(([v, label]) => (
        <Pressable key={v} accessibilityRole="button" accessibilityState={{ selected: v === value }} onPress={() => onChange(v)} style={[s.segItem, v === value && { backgroundColor: pal.fg }]}>
          <Text style={{ color: v === value ? pal.bg : pal.fg, fontSize: 14, fontWeight: "500" }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Ctl({ label, text, onPress, pal, big }: { label: string; text: string; onPress: () => void; pal: Pal; big?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[s.ctl, { borderColor: pal.border }, big && { backgroundColor: pal.fg, width: 56, height: 56, borderRadius: 28 }]}>
      <Text style={{ color: big ? pal.bg : pal.fg, fontSize: big ? 20 : 16 }}>{text}</Text>
    </Pressable>
  );
}

function Row({ label, value, children, pal }: { label: string; value: string; children: React.ReactNode; pal: Pal }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: pal.fg, fontWeight: "500" }}>{label}</Text>
        <Text style={{ color: pal.muted, fontSize: 13 }}>{value}</Text>
      </View>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  iconBtn: { minWidth: TOUCH, minHeight: TOUCH, alignItems: "center", justifyContent: "center" },
  seg: { flexDirection: "row", borderWidth: 1, borderRadius: 999, padding: 2 },
  segItem: { minHeight: 44, paddingHorizontal: 12, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, gap: 8, alignItems: "center" },
  listen: { minHeight: TOUCH, paddingHorizontal: 20, borderWidth: 1, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  speed: { flexDirection: "row", alignItems: "center", gap: 8 },
  controls: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "center" },
  ctl: { minWidth: TOUCH, minHeight: TOUCH, borderWidth: 1, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  fast: { flex: 1, justifyContent: "center", paddingHorizontal: 12, gap: 16 },
  guide: { height: 14, width: 2, alignSelf: "center" },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: StyleSheet.hairlineWidth, padding: 20, paddingBottom: 36, gap: 16 },
  theme: { minHeight: TOUCH, minWidth: 130, flexGrow: 1, borderRadius: 10, alignItems: "center", justifyContent: "center" },
});
