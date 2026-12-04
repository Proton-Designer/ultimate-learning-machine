// Settings: the web's words (app/(app)/settings and components/settings). "Saved." only once the database has said so.
import { useState } from "react";
import { View } from "react-native";

import { Failed, SignedIn, useLoad } from "@/components/library/parts";
import { Button, Card, Field, Loading, Screen, T } from "@/components/ui";
import {
  ABOUT_KEYS,
  ABOUT_LABELS,
  ABOUT_LIMITS,
  EMPTY_ABOUT,
  loadAboutYou,
  loadKeyStatuses,
  loadReviewSettings,
  MAX_DAILY_NEW_LIMIT,
  MAX_SESSION_MINUTES,
  MIN_DAILY_NEW_LIMIT,
  MIN_SESSION_MINUTES,
  saveAboutYou,
  saveReviewSettings,
  type AboutYou,
  type SelfMasterySessionSettings,
} from "@/data/settings";
import { useAuth } from "@/lib/auth";
import { isEmptyAbout } from "@/lib/self-mastery/own-context/fields";
import { NEW_KEPT } from "@/lib/self-mastery/session/queue-limits";
import { supabase } from "@/lib/supabase";
import { space } from "@/lib/theme";

const HINTS: Record<keyof AboutYou, string> = {
  role: "For example: I run a small cleaning company.",
  businesses: "What you work on, in a few lines.",
  goals: "What you are trying to get better at.",
};

type Message = { ok: boolean; text: string } | null;
const Said = ({ message }: { message: Message }) =>
  message ? (
    <T tone={message.ok ? "small" : "error"} accessibilityLiveRegion="polite">
      {message.text}
    </T>
  ) : null;

function Review({ userId, initial }: { userId: string; initial: SelfMasterySessionSettings }) {
  const [newCards, setNewCards] = useState(String(initial.dailyNewLimit));
  const [minutes, setMinutes] = useState(String(initial.sessionTargetMinutes));
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    // Number("") is 0: an empty field must not become a silent "no new cards"
    const next = { dailyNewLimit: newCards.trim() === "" ? Number.NaN : Number(newCards), sessionTargetMinutes: minutes.trim() === "" ? Number.NaN : Number(minutes) };
    setMessage(null);
    setBusy(true);
    const out = await saveReviewSettings(supabase, userId, next);
    setBusy(false);
    setMessage(out.ok ? { ok: true, text: "Saved." } : { ok: false, text: out.message });
  }

  return (
    <View style={{ gap: space(3) }}>
      <T tone="small">
        A session fits your session length at your own pace. Cards that are due come first, but when new ones are waiting room is kept for up to {NEW_KEPT} of them: due cards that don&apos;t fit stay due. New cards never go over your allowance for the day.
      </T>
      <Field label="New cards per day" keyboardType="number-pad" value={newCards} onChangeText={setNewCards} />
      <T tone="small">
        {MIN_DAILY_NEW_LIMIT}–{MAX_DAILY_NEW_LIMIT}. Cards you have already started today count against it.
      </T>
      <Field label="Daily session length" accessibilityLabel="Daily session length (minutes)" keyboardType="number-pad" value={minutes} onChangeText={setMinutes} />
      <T tone="small">
        {MIN_SESSION_MINUTES}–{MAX_SESSION_MINUTES} minutes.
      </T>
      <Button title="Save" variant="outline" busy={busy} onPress={() => void save()} />
      <Said message={message} />
    </View>
  );
}

function About({ userId, initial }: { userId: string; initial: AboutYou }) {
  const [about, setAbout] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  async function save(next: AboutYou) {
    setMessage(null);
    setBusy(true);
    const out = await saveAboutYou(supabase, userId, next);
    setBusy(false);
    if (!out.ok) return setMessage({ ok: false, text: out.message });
    setSaved(out.about);
    setAbout(out.about);
    setMessage({ ok: true, text: isEmptyAbout(out.about) ? "Cleared." : "Saved." });
  }

  return (
    <View style={{ gap: space(3) }}>
      <T tone="small">
        Optional. Only you can see it. It is sent to your own AI provider only when you ask for an example from your world or more on an idea on a lesson, or for scenario questions on a book or a lesson. What was already written stays until you ask for it again; examples can be removed on
        their lessons.
      </T>
      {ABOUT_KEYS.map((key) => (
        <Field
          key={key}
          label={ABOUT_LABELS[key]}
          multiline
          maxLength={ABOUT_LIMITS[key]}
          placeholder={HINTS[key]}
          value={about[key]}
          editable={!busy}
          onChangeText={(text) => {
            setAbout((a) => ({ ...a, [key]: text }));
            setMessage(null);
          }}
        />
      ))}
      <Button title="Save" variant="outline" busy={busy} onPress={() => void save(about)} />
      {!isEmptyAbout(saved) ? <Button title="Clear" variant="ghost" disabled={busy} onPress={() => void save(EMPTY_ABOUT)} /> : null}
      <Said message={message} />
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card style={{ gap: space(3) }}>
      <T tone="heading" accessibilityRole="header">
        {title}
      </T>
      {children}
    </Card>
  );
}

function Settings({ userId }: { userId: string }) {
  const { session } = useAuth();
  const [leaving, setLeaving] = useState(false);
  const [review, reloadReview] = useLoad(() => loadReviewSettings(supabase, userId), userId);
  const [about, reloadAbout] = useLoad(() => loadAboutYou(supabase, userId), userId);
  const [keys, reloadKeys] = useLoad(() => loadKeyStatuses(supabase, userId), userId);

  return (
    <Screen>
      <T tone="title">Settings</T>
      <T tone="muted">Your account and how ULM works for you.</T>
      <Section title="Account">
        <T tone="muted">{session?.user.email ?? "Signed in"}</T>
      </Section>
      <Section title="Review">
        {review.status === "loading" ? <Loading /> : null}
        {review.status === "failed" ? <Failed words="Couldn't load this just now." onRetry={reloadReview} /> : null}
        {review.status === "ok" ? <Review userId={userId} initial={review.data} /> : null}
      </Section>
      {about.status === "ok" && about.data.available === false ? null : (
        <Section title="About you">
          {about.status === "loading" ? <Loading /> : null}
          {about.status === "failed" || (about.status === "ok" && about.data.available === "unknown") ? <Failed words="Couldn't load this just now." onRetry={reloadAbout} /> : null}
          {about.status === "ok" && about.data.available === true ? <About userId={userId} initial={about.data.about} /> : null}
        </Section>
      )}
      <Section title="AI keys">
        <T tone="muted">
          An AI key is what turns a book into lessons and cards, and it powers ranked search and AI feedback. A book can&apos;t be processed until you add a key or connect an agent. Reading, your library and the cards you already have work without one. The AI service charges for use, so ULM
          doesn&apos;t build that cost in: you connect your own account, and nothing is charged until you do.
        </T>
        {keys.status === "loading" ? <Loading /> : null}
        {keys.status === "failed" || (keys.status === "ok" && keys.data === null) ? <Failed words="Your keys couldn't be checked just now." onRetry={reloadKeys} /> : null}
        {keys.status === "ok" && keys.data
          ? keys.data.map((k) => (
              <View key={k.id} style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: space(2) }}>
                <T>{k.label}</T>
                <T tone="small">{k.last4 ? `connected · ····${k.last4}` : "not connected"}</T>
              </View>
            ))
          : null}
        <T tone="small">Adding, testing and removing keys are in the web app for now.</T>
      </Section>
      <T tone="small">Notifications, use without internet, connected AI apps, what you opened and deleting your account are in the web app for now.</T>
      <Button
        title="Sign out"
        variant="outline"
        busy={leaving}
        onPress={async () => {
          setLeaving(true);
          await supabase.auth.signOut({ scope: "local" });
          setLeaving(false);
        }}
      />
    </Screen>
  );
}

export default function SettingsTab() {
  return <SignedIn>{(userId) => <Settings userId={userId} />}</SignedIn>;
}
