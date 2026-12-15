"use client";

import { useState } from "react";
import { Crown, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { changeGroupCode, joinGroup, leaveGroup, makeGroup, removeMember, shareBook, showMyPoints, showMyReading, stopSharingBook, type GroupResult } from "@/app/(app)/library/shared/actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import type { Period, PeriodInfo } from "@/lib/groups/periods";
import { leaderboard, shortCount, type Group, type GroupBook, type GroupMember } from "@/lib/groups/rules";
import {
  ABOUT,
  CODE_WORDS,
  COPY_WORDS,
  CUT,
  FAILURE_WORDS,
  LEAVE,
  LEAVE_OWNER,
  NAME_MAX,
  NO_BOARD,
  NO_BOOK_YET,
  NO_BOOKS_SHARED,
  NO_READING,
  NO_SUCH_CODE,
  NOT_SAVED,
  POINTS_AS_OF,
  POINTS_FAILED,
  POINTS_NUDGE,
  READING_NUDGE,
  REMOVED_WORDS,
  SHOWN_MAX,
} from "@/lib/groups/words";

const field = "h-11 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-base";
/** A button whose words hold a name or a title: it wraps and grows. max-sm:h-auto because the shared button has a fixed height on phones. */
const wraps = "h-auto max-sm:h-auto min-h-11 max-w-full py-2 whitespace-normal text-left [overflow-wrap:anywhere]";
const card = "flex min-w-0 flex-col gap-4 rounded-3xl border border-border/40 bg-card p-4 [overflow-wrap:anywhere]";

/** One press at a time on the whole screen; what went wrong is said where it was pressed. */
function useSaving() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ where: string; what: SaveProblem | string } | null>(null);
  async function run(where: string, work: () => Promise<GroupResult>): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    const out = await runSave(work, { failedMessage: NOT_SAVED, messages: { timeout: NOT_SAVED, unreachable: NOT_SAVED } });
    setBusy(false);
    if (!out.ok) setProblem({ where, what: { failure: out.failure, message: out.message } });
    else if (!out.value.ok) setProblem({ where, what: out.value.why === "no_such_code" ? NO_SUCH_CODE : FAILURE_WORDS[out.value.why] });
    return out.ok && out.value.ok;
  }
  return { busy, run, problem };
}
type Saving = ReturnType<typeof useSaving>;

function Problem({ saving, where }: { saving: Saving; where: string }) {
  if (saving.problem?.where !== where) return null;
  const what = saving.problem.what;
  return typeof what === "string" ? (
    <p role="alert" className="text-sm text-destructive">
      {what}
    </p>
  ) : (
    <SaveProblemNotice problem={what} />
  );
}

function Start({ saving }: { saving: Saving }) {
  const [shown, setShown] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const noName = shown.trim() === "";
  return (
    <section aria-labelledby="start-group" className={card}>
      <h2 id="start-group" className="text-base font-semibold">
        Make or join a group
      </h2>
      <label className="flex flex-col gap-1 text-sm">
        The name others in the group see for you
        <input value={shown} onChange={(e) => setShown(e.target.value)} maxLength={SHOWN_MAX} disabled={saving.busy} className={field} />
      </label>
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await saving.run("make", () => makeGroup(name, shown))) setName("");
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          New group&apos;s name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={NAME_MAX} disabled={saving.busy} className={field} />
        </label>
        <Button type="submit" className="min-h-11 self-start" disabled={saving.busy || noName || name.trim() === ""}>
          Make the group
        </Button>
        <Problem saving={saving} where="make" />
      </form>
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await saving.run("join", () => joinGroup(code, shown))) setCode("");
        }}
      >
        <label className="flex flex-col gap-1 text-sm">
          Code of a group you were invited to
          <input value={code} onChange={(e) => setCode(e.target.value)} maxLength={60} autoCapitalize="characters" autoComplete="off" spellCheck={false} disabled={saving.busy} className={field} />
        </label>
        <Button type="submit" variant="outline" className="min-h-11 self-start" disabled={saving.busy || noName || code.trim() === ""}>
          Join
        </Button>
        <Problem saving={saving} where="join" />
      </form>
    </section>
  );
}

function SharedBook({ book, by, mine, saving, groupId }: { book: GroupBook; by: string; mine: boolean; saving: Saving; groupId: string }) {
  return (
    <li className="min-w-0 border-t border-border/40 pt-2" data-testid="shared-book">
      <details>
        <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 text-sm">
          <span className="font-medium">{book.title}</span>
          <span className="text-xs text-muted-foreground">
            {book.ideas.length === 1 ? "1 idea" : `${book.ideas.length} ideas`}, shared by {mine ? "you" : by}
          </span>
        </summary>
        <ol className="flex list-decimal flex-col gap-2 pl-6 text-sm">
          {book.ideas.map((idea, i) => (
            <li key={i}>
              <span className="font-medium">{idea.title}</span>
              {idea.claim ? <span className="block text-muted-foreground">{idea.claim}</span> : null}
            </li>
          ))}
        </ol>
      </details>
      {mine ? (
        <Button type="button" variant="outline" className={`mt-2 ${wraps}`} disabled={saving.busy} onClick={() => void saving.run(`books-${groupId}`, () => stopSharingBook(groupId, book.bookId))}>
          Stop sharing {book.title}
        </Button>
      ) : null}
    </li>
  );
}

const fmt = (n: number | null) => (n ?? 0).toLocaleString("en-US");
const pointsWord = (n: number | null) => `${fmt(n)} ${n === 1 ? "point" : "points"}`;

function PeriodTabs({ period, setPeriod, periods, groupId }: { period: Period; setPeriod: (p: Period) => void; periods: PeriodInfo; groupId: string }) {
  const tab = (p: Period, label: string) => (
    <button
      type="button"
      role="tab"
      id={`tab-${groupId}-${p}`}
      aria-selected={period === p}
      aria-controls={`board-${groupId}`}
      onClick={() => setPeriod(p)}
      className={`min-h-11 flex-1 rounded-full px-3 text-sm font-medium transition-colors ${period === p ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div role="tablist" aria-label="Leaderboard period" className="flex gap-1 rounded-full bg-background/60 p-1">
        {tab("week", "This week")}
        {tab("month", "This month")}
      </div>
      <p className="text-center text-xs text-muted-foreground" data-testid="resets">
        {period === "week" ? `Resets Monday · ${periods.weekDaysLeft === 1 ? "1 day" : `${periods.weekDaysLeft} days`} left` : `Resets ${periods.monthResets}`}
      </p>
    </div>
  );
}

function Podium({ top, me, period }: { top: GroupMember[]; me: string; period: Period }) {
  // shown 2nd, 1st, 3rd, so the winner stands in the middle and tallest
  const order = [top[1], top[0], top[2]];
  const height = ["h-16", "h-24", "h-12"];
  const place = [2, 1, 3];
  return (
    <ol className="grid grid-cols-3 items-end gap-2" data-testid="podium" aria-label="Top three">
      {order.map((m, i) =>
        m ? (
          <li key={m.userId} className="flex min-w-0 flex-col items-center gap-1 text-center" data-testid={`podium-${place[i]}`} aria-label={`Place ${place[i]}`}>
            {place[i] === 1 ? <Crown aria-label="First place" className="size-5 text-primary" /> : null}
            <span className={`w-full truncate text-sm font-medium ${m.userId === me ? "text-primary" : ""}`}>
              {m.name}
              {m.userId === me ? " (you)" : ""}
            </span>
            <span className="text-xs text-muted-foreground">{pointsWord(period === "week" ? m.week : m.month)}</span>
            <span
              className={`flex w-full items-start justify-center rounded-t-2xl pt-1 text-lg font-semibold ${height[i]} ${place[i] === 1 ? "bg-accent text-accent-foreground" : "bg-background/60 text-muted-foreground"} ${m.userId === me ? "ring-2 ring-primary" : ""}`}
            >
              {place[i]}
            </span>
          </li>
        ) : (
          <li key={`empty-${i}`} aria-hidden className="h-12" />
        ),
      )}
    </ol>
  );
}

function Leaderboard({ group, me, periods, self, pointsFailed, saving }: { group: Group; me: string; periods: PeriodInfo; self: GroupMember | undefined; pointsFailed: boolean; saving: Saving }) {
  const [period, setPeriod] = useState<Period>("week");
  const board = leaderboard(group.members, period);
  const rest = board.slice(3);
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">Leaderboard</h3>
      <PeriodTabs period={period} setPeriod={setPeriod} periods={periods} groupId={group.id} />
      <div id={`board-${group.id}`} role="tabpanel" aria-labelledby={`tab-${group.id}-${period}`} className="flex flex-col gap-3" data-testid="leaderboard">
        {board.length === 0 ? <p className="text-sm text-muted-foreground">{NO_BOARD}</p> : <Podium top={board.slice(0, 3)} me={me} period={period} />}
        {rest.length > 0 ? (
          <ol className="flex flex-col gap-1" data-testid="leaderboard-rest">
            {rest.map((m, i) => (
              <li key={m.userId} className={`flex min-h-11 items-center gap-3 rounded-2xl px-3 text-sm ${m.userId === me ? "bg-accent text-accent-foreground" : "bg-background/40"}`} data-me={m.userId === me || undefined}>
                <span className="w-5 text-right text-muted-foreground">{i + 4}</span>
                <span className="min-w-0 flex-1 truncate">
                  {m.name}
                  {m.userId === me ? " (you)" : ""}
                </span>
                <span className="tabular-nums">{fmt(period === "week" ? m.week : m.month)}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
      {self ? (
        <ShowSwitch
          label="Show my points here"
          on={self.showPoints}
          nudge={POINTS_NUDGE}
          disabled={saving.busy}
          onChange={(on) => void saving.run(`points-${group.id}`, () => showMyPoints(group.id, on))}
        />
      ) : null}
      <Problem saving={saving} where={`points-${group.id}`} />
      {pointsFailed && (self?.showPoints || self?.showReading) ? <p className="text-xs text-muted-foreground">{POINTS_FAILED}</p> : null}
    </div>
  );
}

/** A per-group opt-in: off by default, and when off a nudge says what turning it on does. */
function ShowSwitch({ label, on, nudge, disabled, onChange }: { label: string; on: boolean; nudge: string; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={`flex flex-col gap-1 rounded-2xl p-3 ${on ? "bg-background/40" : "border border-primary/40 bg-accent/40"}`}>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
        {label}
        <Switch checked={on} onCheckedChange={onChange} disabled={disabled} aria-label={label} />
      </label>
      {on ? null : <p className="text-xs text-primary">{nudge}</p>}
    </div>
  );
}

function ReadingNow({ group, me, self, saving }: { group: Group; me: string; self: GroupMember | undefined; saving: Saving }) {
  const readers = group.members.filter((m) => m.showReading && m.reading);
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-background/40 p-3" data-testid="reading-now">
      <h3 className="text-sm font-medium">Reading now</h3>
      {readers.length === 0 ? <p className="text-sm text-muted-foreground">{NO_READING}</p> : null}
      <ul className="flex flex-col gap-3 empty:hidden">
        {readers.map((m) => {
          const r = m.reading!;
          return (
            <li key={m.userId} className="flex min-w-0 flex-col gap-1" data-testid="reader-row">
              <div className="flex min-w-0 items-baseline justify-between gap-2 text-sm">
                <span className={`shrink-0 font-medium ${m.userId === me ? "text-primary" : ""}`}>
                  {m.name}
                  {m.userId === me ? " (you)" : ""}
                </span>
                <span className="min-w-0 truncate text-muted-foreground">{r.title ?? NO_BOOK_YET}</span>
              </div>
              {r.title && r.pct !== null ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${m.name}: ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.pct}>
                  <div className="h-full rounded-full bg-primary" style={{ width: `${r.pct}%` }} />
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {r.title && r.pct !== null ? `${r.pct}% · ` : ""}
                {shortCount(r.wordsToday)} words today
              </p>
            </li>
          );
        })}
      </ul>
      {self ? (
        <ShowSwitch
          label="Show my reading here"
          on={self.showReading}
          nudge={READING_NUDGE}
          disabled={saving.busy}
          onChange={(on) => void saving.run(`reading-${group.id}`, () => showMyReading(group.id, on))}
        />
      ) : null}
      <Problem saving={saving} where={`reading-${group.id}`} />
    </div>
  );
}

function OneGroup({ group, me, code, books, pointsFailed, periods, saving }: { group: Group; me: string; code: string | undefined; books: { id: string; title: string }[]; pointsFailed: boolean; periods: PeriodInfo; saving: Saving }) {
  const [pick, setPick] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const self = group.members.find((m) => m.userId === me);
  const nameOf = (userId: string) => group.members.find((m) => m.userId === userId)?.name ?? "a member";
  const h = `group-${group.id}`;
  return (
    <section aria-labelledby={h} className={card} data-testid="group">
      <header className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id={h} className="text-lg font-semibold">
            {group.name}
          </h2>
          <p className="text-xs text-muted-foreground">{group.members.length === 1 ? "1 member" : `${group.members.length} members`}</p>
        </div>
        {group.isOwner && code ? (
          <Button type="button" variant={inviting ? "secondary" : "outline"} className="min-h-11 shrink-0 rounded-full" aria-expanded={inviting} onClick={() => setInviting(!inviting)}>
            <UserPlus aria-hidden className="size-4" />
            Invite
          </Button>
        ) : null}
      </header>

      {group.isOwner && code && inviting ? (
        <div className="flex flex-col gap-2 rounded-2xl bg-background/40 p-3">
          <p className="text-sm">
            Code: <code data-testid="group-code">{code.match(/.{1,5}/g)?.join("-")}</code>
          </p>
          <p className="text-xs text-muted-foreground">
            {CODE_WORDS} {REMOVED_WORDS}
          </p>
          <Button type="button" variant="outline" className="min-h-11 self-start" disabled={saving.busy} onClick={() => void saving.run(`code-${group.id}`, () => changeGroupCode(group.id))}>
            Change the code
          </Button>
          <Problem saving={saving} where={`code-${group.id}`} />
        </div>
      ) : null}

      <Leaderboard group={group} me={me} periods={periods} self={self} pointsFailed={pointsFailed} saving={saving} />
      <ReadingNow group={group} me={me} self={self} saving={saving} />
      <p className="text-xs text-muted-foreground">{POINTS_AS_OF}</p>

      <h3 className="text-sm font-medium">Shared books</h3>
      {group.books.length === 0 ? <p className="text-sm text-muted-foreground">{NO_BOOKS_SHARED}</p> : null}
      <ul className="flex flex-col gap-2 empty:hidden">
        {group.books.map((b) => (
          <SharedBook key={`${b.userId}-${b.bookId}`} book={b} by={nameOf(b.userId)} mine={b.userId === me} saving={saving} groupId={group.id} />
        ))}
      </ul>
      {books.length > 0 ? (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            Share one of your books
            <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={saving.busy} className={field}>
              <option value="">Choose a book</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-muted-foreground">{COPY_WORDS}</p>
          <Button
            type="button"
            className="min-h-11 self-start"
            disabled={saving.busy || pick === ""}
            onClick={async () => {
              if (await saving.run(`books-${group.id}`, () => shareBook(group.id, pick))) setPick("");
            }}
          >
            Share with this group
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">You have no ready book to share.</p>
      )}
      <Problem saving={saving} where={`books-${group.id}`} />

      <h3 className="text-sm font-medium">Members</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {group.members.map((m) => (
          <li key={m.userId} className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0">
              {m.name}
              {m.userId === me ? " (you)" : ""}
            </span>
            {group.isOwner && m.userId !== me ? (
              removing === m.userId ? (
                <>
                  <Button
                    type="button"
                    variant="destructive"
                    className={wraps}
                    disabled={saving.busy}
                    onClick={async () => {
                      await saving.run(`members-${group.id}`, () => removeMember(group.id, m.userId));
                      setRemoving(null);
                    }}
                  >
                    Yes, remove {m.name} and what they shared
                  </Button>
                  <Button type="button" variant="ghost" className="min-h-11" onClick={() => setRemoving(null)}>
                    Keep
                  </Button>
                </>
              ) : (
                <Button type="button" variant="ghost" className={wraps} disabled={saving.busy} onClick={() => setRemoving(m.userId)}>
                  Remove {m.name}
                </Button>
              )
            ) : null}
          </li>
        ))}
      </ul>
      <Problem saving={saving} where={`members-${group.id}`} />

      {leaving ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="w-full text-sm">{group.isOwner ? LEAVE_OWNER : LEAVE}</p>
          <Button type="button" variant="destructive" className="min-h-11" disabled={saving.busy} onClick={() => void saving.run(`leave-${group.id}`, () => leaveGroup(group.id))}>
            {group.isOwner ? "Yes, end this group" : "Yes, leave this group"}
          </Button>
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => setLeaving(false)}>
            Stay
          </Button>
        </div>
      ) : (
        <Button type="button" variant="ghost" className="min-h-11 self-start" disabled={saving.busy} onClick={() => setLeaving(true)}>
          {group.isOwner ? "End this group" : "Leave this group"}
        </Button>
      )}
      <Problem saving={saving} where={`leave-${group.id}`} />
    </section>
  );
}

/** Friends: shared library, leaderboard and reading now (card F24, part 2; feedback plan 2026-12 §6). Everything shown comes from the server; after a press the page is read again. */
export function SharedLibrary({
  me,
  groups,
  codes,
  books,
  pointsFailed,
  cut = false,
  periods = { weekDaysLeft: 7, monthResets: "the 1st" },
}: {
  me: string;
  groups: Group[];
  codes: Record<string, string>;
  books: { id: string; title: string }[];
  pointsFailed: boolean;
  cut?: boolean;
  periods?: PeriodInfo;
}) {
  const saving = useSaving();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-sm text-muted-foreground">{ABOUT}</p>
      {cut ? (
        <p role="status" className="text-sm text-muted-foreground">
          {CUT}
        </p>
      ) : null}
      {groups.map((g) => (
        <OneGroup key={g.id} group={g} me={me} code={codes[g.id]} books={books} pointsFailed={pointsFailed} periods={periods} saving={saving} />
      ))}
      <Start saving={saving} />
    </div>
  );
}
