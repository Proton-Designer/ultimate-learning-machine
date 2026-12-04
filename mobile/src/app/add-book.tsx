import * as DocumentPicker from "expo-document-picker";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { Button, Card, Field, Screen, T } from "@/components/ui";
import { SignedIn } from "@/components/library/parts";
import { addBook, cancelAttempt, newAttempt, readLink, type Source } from "@/data/add-book";
import { colors, TOUCH } from "@/lib/theme";

type Tab = "file" | "paste" | "link";
const TABS: [Tab, string][] = [
  ["file", "File"],
  ["paste", "Paste text"],
  ["link", "Link"],
];

// The web's words (components/upload/upload-book-dialog.tsx).
const INTRO = "Add a PDF, EPUB, TXT or Markdown file up to 50 MB, pasted text, or a link. It is turned into lessons and cards for you to study.";
const NO_TITLE = "Give this book a title.";

function AddBook() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("file");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [file, setFile] = useState<Extract<Source, { kind: "file" }> | null>(null);
  const [paste, setPaste] = useState("");
  const [link, setLink] = useState("");
  const [linked, setLinked] = useState<Extract<Source, { kind: "link" }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // one attempt, one book: kept across retries; a changed title, author or text starts a new one (data/add-book.ts)
  const attempt = useRef(newAttempt());
  // leaving the screen takes an unfinished attempt back out, as closing the web's dialog does
  // ...but never an add that is still working: leaving mid-upload lets it finish (the web won't close its dialog while it works)
  const working = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    const a = attempt.current;
    return () => {
      gone.current = true;
      if (!working.current && (a.id || a.uploaded)) void cancelAttempt(a);
    };
  }, []);

  async function pick() {
    setError(null);
    const r = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "application/epub+zip", "text/plain", "text/markdown"],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    setFile({ kind: "file", uri: a.uri, name: a.name, size: a.size ?? 0 });
    if (!title.trim()) setTitle(a.name.replace(/\.[^.]+$/, ""));
  }

  async function read() {
    setError(null);
    setBusy(true);
    try {
      const r = await readLink(link);
      if (!r.ok) return setError(r.message);
      setLinked({ kind: "link", link: link.trim(), text: r.text, from: r.kind });
      if (!title.trim()) setTitle(r.title);
      if (!author.trim() && r.author) setAuthor(r.author);
    } finally {
      setBusy(false);
    }
  }

  const source: Source | null = tab === "file" ? file : tab === "paste" ? (paste.trim() ? { kind: "paste", text: paste } : null) : linked;

  async function add() {
    setError(null);
    if (!source) return;
    if (!title.trim()) return setError(NO_TITLE);
    setBusy(true);
    working.current = true;
    try {
      const r = await addBook({ title, author, mode: "standard", source }, attempt.current);
      if (gone.current) {
        // the person left while it worked: a finished book stays (it is in the library); an unfinished one is taken out
        if (!r.ok) void cancelAttempt(attempt.current);
        return;
      }
      if (!r.ok) return setError(r.message);
      router.replace(`/book/${r.bookId}`);
    } catch {
      if (gone.current) return void cancelAttempt(attempt.current);
      setError("Something went wrong. Try again.");
    } finally {
      working.current = false;
      if (!gone.current) setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen edges={["top", "bottom"]}>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={{ minHeight: TOUCH, justifyContent: "center" }}>
          <T tone="muted">‹ Library</T>
        </Pressable>
        <T tone="title">Add a book</T>
        <T tone="muted">{INTRO}</T>

        <View style={s.tabs} accessibilityRole="tablist">
          {TABS.map(([v, label]) => (
            <Pressable
              key={v}
              accessibilityRole="tab"
              accessibilityState={{ selected: v === tab }}
              onPress={() => {
                setTab(v);
                setError(null);
              }}
              style={[s.tab, v === tab && s.tabOn]}>
              <Text style={[s.tabText, v === tab && { color: colors.primaryForeground }]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        <Card style={{ gap: 14 }}>
          {tab === "file" ? (
            <>
              <T tone="muted">{file ? `${file.name}` : "Choose a PDF, EPUB, TXT or Markdown file to get started."}</T>
              <Button title={file ? "Choose another file" : "Choose file"} variant="outline" onPress={pick} />
              <T tone="small">Works best with non-fiction. A scanned PDF (pictures of pages, no text) can&apos;t be read.</T>
            </>
          ) : null}
          {tab === "paste" ? <Field label="Text" value={paste} onChangeText={setPaste} multiline placeholder="Paste the text here" /> : null}
          {tab === "link" ? (
            <>
              <Field label="Link" value={link} onChangeText={(t) => (setLink(t), setLinked(null))} autoCapitalize="none" keyboardType="url" placeholder="https://" />
              <Button title={linked ? "Read again" : "Read the link"} variant="outline" busy={busy && !linked} disabled={!link.trim()} onPress={read} />
              {linked ? <T tone="small">{`Read ${linked.text.length.toLocaleString()} characters.`}</T> : null}
            </>
          ) : null}

          <Field label="Title" value={title} onChangeText={setTitle} />
          <Field label="Author (optional)" value={author} onChangeText={setAuthor} />
          {error ? (
            <T tone="error" accessibilityLiveRegion="polite">
              {error}
            </T>
          ) : null}
          <Button title="Add to library" busy={busy} disabled={!source} onPress={add} />
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  tabs: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  tab: { minHeight: TOUCH, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  tabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { color: colors.foreground, fontSize: 15, fontWeight: "500" },
});

export default function AddBookScreen() {
  return <SignedIn>{() => <AddBook />}</SignedIn>;
}
