// What the web's session shows under a revealed answer: AI feedback on what was typed, and feedback an agent attached to earlier answers. Asked for
// only after the reveal (it sends the correct answer to a third party), never awaited by the rating buttons, and nothing at all when there is none.
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { Card, T } from "@/components/ui";
import { answerFeedback, cardFeedback, markFeedbackSeen, type AnswerFeedback, type FeedbackState } from "@/data/server-actions";
import { AGENT_NOTES_TITLE, aiSuggests, FEEDBACK_QUEUED, suggestedThen, youWrote } from "@/data/words";
import { space } from "@/lib/theme";

/** Mount it with the card's id as its key: a reply for a card the person has left goes nowhere. `onFeedback` hears what landed, to save with the rating. */
export function AnswerFeedbackPanel({ cardId, answer, onFeedback }: { cardId: string; answer: string; onFeedback: (feedback: AnswerFeedback) => void }) {
  const [ai, setAi] = useState<AnswerFeedback | null>(null);
  const [queued, setQueued] = useState(false);
  const [agent, setAgent] = useState<FeedbackState | null>(null);
  // what was typed and who listens, as they were at the reveal: neither asks again
  const asked = useRef({ answer, onFeedback });

  useEffect(() => {
    let alive = true;
    const { answer: typed, onFeedback: heard } = asked.current;
    if (typed.trim()) {
      answerFeedback(cardId, typed)
        .then((f) => {
          if (!alive || !f) return;
          if ("queued" in f) return setQueued(true);
          setAi(f);
          heard(f);
        })
        .catch(() => {}); // the same as none
    }
    cardFeedback(cardId)
      .then((state) => {
        if (!alive) return;
        setAgent(state);
        const fresh = state.notes.filter((n) => n.isNew).map((n) => n.id);
        if (fresh.length > 0) void markFeedbackSeen(fresh).catch(() => {});
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [cardId]);

  return (
    <>
      {ai ? (
        <Card>
          <T>{ai.feedback}</T>
          {ai.suggestedRating ? <T tone="small">{aiSuggests(ai.suggestedRating)}</T> : null}
        </Card>
      ) : null}
      {queued || agent?.pending ? <T tone="small">{FEEDBACK_QUEUED}</T> : null}
      {agent && agent.notes.length > 0 ? (
        <Card>
          <T tone="label">{AGENT_NOTES_TITLE}</T>
          {agent.notes.map((n) => (
            <View key={n.id} style={{ gap: space(0.5) }}>
              <T tone="small">{youWrote(n.attempt)}</T>
              <T>{n.feedback}</T>
              {n.suggestedRating ? <T tone="small">{suggestedThen(n.suggestedRating as 1 | 2 | 3 | 4)}</T> : null}
              {n.sourceLabel ? <T tone="small">{n.sourceLabel}</T> : null}
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}
