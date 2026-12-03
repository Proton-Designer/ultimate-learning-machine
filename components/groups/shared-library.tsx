"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { changeGroupCode, joinGroup, leaveGroup, makeGroup, removeMember, shareBook, showMyPoints, stopSharingBook, type GroupResult } from "@/app/(app)/library/shared/actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { leaderboard, type Group, type GroupBook } from "@/lib/groups/rules";
import { ABOUT, CODE_WORDS, COPY_WORDS, CUT, FAILURE_WORDS, LEAVE, LEAVE_OWNER, NAME_MAX, NO_SUCH_CODE, NOT_SAVED, POINTS_AS_OF, POINTS_FAILED, REMOVED_WORDS, SHOWN_MAX } from "@/lib/groups/words";

const field = "h-11 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-base";
/** A button whose words hold a name or a title: it wraps and grows. max-sm:h-auto because the shared button has a fixed height on phones. */
const wraps = "h-auto max-sm:h-auto min-h-11 max-w-full py-2 whitespace-normal text-left [overflow-wrap:anywhere]";
const card = "flex min-w-0 flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4 [overflow-wrap:anywhere]";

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

function OneGroup({ group, me, code, books, pointsFailed, saving }: { group: Group; me: string; code: string | undefined; books: { id: string; title: string }[]; pointsFailed: boolean; saving: Saving }) {
  const [pick, setPick] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const self = group.members.find((m) => m.userId === me);
  const board = leaderboard(group.members);
  const nameOf = (userId: string) => group.members.find((m) => m.userId === userId)?.name ?? "a member";
  const h = `group-${group.id}`;
  return (
    <section aria-labelledby={h} className={card} data-testid="group">
      <h2 id={h} className="text-lg font-semibold">
        {group.name}
      </h2>

      <h3 className="text-sm font-medium">Shared books</h3>
      {group.books.length === 0 ? <p className="text-sm text-muted-foreground">Nobody has shared a book here yet.</p> : null}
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

      <h3 className="text-sm font-medium">Leaderboard</h3>
      {board.length === 0 ? <p className="text-sm text-muted-foreground">Nobody shows their points here.</p> : null}
      <ol className="flex list-decimal flex-col gap-1 pl-6 text-sm empty:hidden" data-testid="leaderboard">
        {board.map((m) => (
          <li key={m.userId}>
            {m.name}
            {m.userId === me ? " (you)" : ""}: {(m.week ?? 0).toLocaleString("en-US")} in the last 7 days, {(m.points ?? 0).toLocaleString("en-US")} in all
          </li>
        ))}
      </ol>
      {board.length > 0 ? <p className="text-xs text-muted-foreground">{POINTS_AS_OF}</p> : null}
      {pointsFailed && self?.showPoints ? <p className="text-xs text-muted-foreground">{POINTS_FAILED}</p> : null}
      {self ? (
        <Button type="button" variant="outline" className="min-h-11 self-start" disabled={saving.busy} onClick={() => void saving.run(`points-${group.id}`, () => showMyPoints(group.id, !self.showPoints))}>
          {self.showPoints ? "Hide my points here" : "Show my points here"}
        </Button>
      ) : null}
      <Problem saving={saving} where={`points-${group.id}`} />

      <h3 className="text-sm font-medium">{group.members.length === 1 ? "1 member" : `${group.members.length} members`}</h3>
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

      {group.isOwner && code ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Invite</h3>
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

/** Shared library and leaderboard (card F24, part 2). Everything shown comes from the server; after a press the page is read again. */
export function SharedLibrary({ me, groups, codes, books, pointsFailed, cut = false }: { me: string; groups: Group[]; codes: Record<string, string>; books: { id: string; title: string }[]; pointsFailed: boolean; cut?: boolean }) {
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
        <OneGroup key={g.id} group={g} me={me} code={codes[g.id]} books={books} pointsFailed={pointsFailed} saving={saving} />
      ))}
      <Start saving={saving} />
    </div>
  );
}
