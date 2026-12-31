import Link from "next/link";
import { requirePageUser } from "@/lib/supabase/auth";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { SessionEntryCard } from "@/components/self-mastery/session/session-entry-card";
import { CalibrationCard } from "@/components/self-mastery/calibration-card";
import { getDueSummary } from "@/app/(app)/personal/self-mastery-session-actions";
import { getCalibration } from "@/lib/self-mastery/get-calibration";
import { getSureMisses } from "@/lib/self-mastery/get-sure-misses";
import { getStreak } from "@/lib/self-mastery/streak/get-streak";
import { StreakCard } from "@/components/self-mastery/streak-card";
import { GoalPoints } from "@/components/self-mastery/goal-points";
import { getGoalPoints, getXp } from "@/lib/self-mastery/xp/get-xp";
import { XpCard } from "@/components/self-mastery/xp-card";
import { CheckInList } from "@/components/promotions/verdict-card";
import { getDueCheckIns } from "@/lib/promotions/read";
import { createClient } from "@/lib/supabase/server";
import { listDuePalaces } from "@/lib/self-mastery/palaces/store";
import { DuePalaces } from "@/components/palaces/due-palaces";
import { trainingBookIds } from "@/lib/self-mastery/training/store";

export const metadata = { title: "Review · ULM" };

export default async function ReviewPage() {
  const user = await requirePageUser();
  const dueSummary = await getDueSummary();
  // A secondary card: if a part of it cannot be read the page still works and the card says which part.
  const [calibration, sure] = dueSummary?.hasBooks ? await Promise.all([getCalibration().catch(() => null), getSureMisses().catch(() => null)]) : [null, null];
  // what was tried and is ready to be answered; a failed read is said, never shown as "nothing due"
  const checkIns = await getDueCheckIns().catch(() => null);
  // palaces can hold the person's own lists, so they are due with or without books; a failed read is said by the card
  const duePalaces = await createClient()
    .then((client) => listDuePalaces(client, user.id, new Date()))
    .catch(() => null);
  // shown only to a person who has a training track; when that can't be read the link is left out and the rest works
  const hasTraining = await createClient()
    .then((client) => trainingBookIds(client, user.id))
    .then((ids) => ids.length > 0)
    .catch(() => false);
  const [xp, streak, goals] = dueSummary?.hasBooks ? await Promise.all([getXp().catch(() => null), getStreak().catch(() => null), getGoalPoints().catch(() => "failed" as const)]) : [null, null, null];

  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title="Review" description="Answer from memory, then check yourself. Cards come back when you are about to forget them." />
      <DuePalaces due={duePalaces} />
      {hasTraining ? (
        <Link href="/review/training" className="flex min-h-11 flex-col justify-center rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="training-link">
          <span className="text-sm font-medium">Training</span>
          <span className="text-xs text-muted-foreground">Your own practices, about 30 minutes a day.</span>
        </Link>
      ) : null}
      {dueSummary && dueSummary.hasBooks ? (
        <>
          <SessionEntryCard dueSummary={dueSummary} />
          <Link href="/review/weak-spots" className="flex min-h-11 flex-col justify-center rounded-2xl border border-border/40 bg-card p-4 transition-colors hover:border-border focus-visible:outline-2" data-testid="weak-spots-link">
            <span className="text-sm font-medium">Weak spots</span>
            <span className="text-xs text-muted-foreground">The ideas you keep missing, and a short drill on them.</span>
          </Link>
        </>
      ) : (
        <div className="flex flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="review-empty">
          <p className="text-sm font-medium">Nothing to review yet</p>
          <p className="text-sm text-muted-foreground">Cards appear here once a book has been added and processed.</p>
          <Link href="/library" className="text-sm underline underline-offset-4">
            Go to your library
          </Link>
        </div>
      )}
      <CheckInList promotions={checkIns} />
      {dueSummary?.hasBooks ? <StreakCard streak={streak} /> : null}
      {dueSummary?.hasBooks ? <XpCard xp={xp} /> : null}
      {dueSummary?.hasBooks ? <GoalPoints goals={goals} /> : null}
      {dueSummary?.hasBooks ? <CalibrationCard verdict={calibration} sure={sure} /> : null}
    </PageContainer>
  );
}
