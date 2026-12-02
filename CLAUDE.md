<!-- agent-team:begin (managed by hub_teams; edits inside this block are overwritten) -->
## Agent team: ULM (`ulm`)
@.agent-team/TEAM.md
**PIPELINE RULE (hard, no exceptions, leads included):** every piece of work is a task in the team pipeline on the hub. `add_pipeline_task` BEFORE you start (assignee = you, title max 60 chars; a task dispatched to you already has its card), `move_task` as it moves (in_progress, review, complete when merged/done), `block_task` when you wait on someone. Files in the run folder (a board, RESUME_PLAN) are your private notes, not the record: mirror every board move to the hub (`scripts/team-task.sh add|stage|block|done` if your harness is file-based). A review is not a task of its own: open NO card for it (no 'Review ...' card); the card's reviewer answers on the work card (`hub-card verdict <card> APPROVE|CHANGES <review-file>`). The hub notices an active member with no open task, says so at your next session start, and shows the gap on the team page and on Ayman's Home.

NEVER BLOCK (hard): anything that can take more than 20 s (tests, builds, deploys, agent-job, waiting for something) runs in the background (Claude Code: run_in_background). Keep reading and answering messages; never sleep-poll; act on the completion notice. Run tests, builds and deploys through `agent-job test|build|deploy -- <command>` (on PATH, or `.agent-team/bin/agent-job`); `agent-job status` shows who is running what, your place in the queue and a rough wait.
Your own role file is `.agent-team/ROLE-<your agent id>.md` (your agent id is in `$AGENT_TEAM_AGENT` and in the SessionStart text); it is
injected at every session start, and you re-read it after any compaction.
<!-- agent-team:end -->
