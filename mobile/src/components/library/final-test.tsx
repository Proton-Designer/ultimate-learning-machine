import { useRouter } from "expo-router";

import { Button, Card, T } from "@/components/ui";
import { formatDay, formatWhen, MIN_IDEAS, type BookTestState } from "@/data/book";

const LEARNED_MEANS = "An idea counts as learned when you last rated one of its questions Good or Easy.";
const ON_THE_WEB = "Take the test in the web app for now.";

/** The final test's state, in the web's words. Taking it is not on the phone yet, and that is said. */
export function FinalTest({ test }: { test: { state: BookTestState; timeZone: string } | "failed" }) {
  const router = useRouter();
  if (test !== "failed" && (test.state.kind === "not_set_up" || test.state.kind === "none")) return null;
  return (
    <Card>
      <T tone="heading">Final test</T>
      {test === "failed" ? <T tone="muted">The final test couldn&apos;t be loaded just now.</T> : null}
      {test !== "failed" ? <Body state={test.state} timeZone={test.timeZone} /> : null}
      {test !== "failed" && (test.state.kind === "waiting" || test.state.kind === "locked" || test.state.kind === "ready") && test.state.missed.length > 0 ? (
        <>
          <T tone="label">Ideas to look at again</T>
          {test.state.missed.map((m) => (
            <T key={m.lessonId} tone="muted">
              • {m.title}
            </T>
          ))}
        </>
      ) : null}
      {test !== "failed" && test.state.kind === "locked" ? <Button title="Go to review" variant="outline" onPress={() => router.navigate("/review")} /> : null}
    </Card>
  );
}

function Body({ state, timeZone }: { state: BookTestState; timeZone: string }) {
  switch (state.kind) {
    case "mastered":
      return <T>Mastered. You passed the final test on {formatDay(state.at, timeZone)}.</T>;
    case "open":
      return <T tone="muted">A test is under way. Your answers so far are saved. {ON_THE_WEB}</T>;
    case "waiting": {
      const when = formatWhen(state.retryAt, timeZone);
      return (
        <>
          <T>
            Not passed yet.{" "}
            {state.toGo ? `From ${when} you can try again, once enough ideas are learned: ${state.toGo} more to go. Review the missed ones first.` : `You can try again from ${when} if enough ideas are still learned then.`}
          </T>
          <T tone="small">The wait is on purpose: right after seeing the answers, a pass would show little about what you remember.</T>
        </>
      );
    }
    case "too_few":
      return (
        <T tone="muted">
          This book has {state.ideas} {state.ideas === 1 ? "idea" : "ideas"} with questions. A final test needs at least {MIN_IDEAS}.
        </T>
      );
    case "locked":
      return (
        <>
          <T>
            You have learned {state.learned} of {state.ideas} ideas. The test opens at {state.needed}: {state.needed - state.learned} to go.
          </T>
          <T tone="small">{LEARNED_MEANS} Reviewing is how ideas get there.</T>
        </>
      );
    case "ready":
      return (
        <T>
          The test is open: {state.questions} questions from this book. {ON_THE_WEB}
        </T>
      );
    default:
      return null;
  }
}
