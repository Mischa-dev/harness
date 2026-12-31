# Revisit a saved opportunity five hours later

Design and offline experiment for [AWD-216](https://workspace.mischanelson.dev/AWD-216).
The question is whether a useful observation can survive a restart **and change
the next decision** when its evidence, owner or permission changes.

## Run it

From the repository root with the locked crates already cached, run

```console
cargo run --offline --locked -p sim --example opportunities
cargo test --offline --locked -p sim --example opportunities
```

There are no inputs or provider options. The example uses the existing
[fake clock](../../../core/src/clock.rs) and a one-shot schedule in a temporary
directory. It closes and reopens its files before revisiting, then again
before retrying each decision. It deletes the directory on exit. Exit codes
are 0 for pass, 1 for failed checks and 2 for invalid arguments or setup.

## A small experiment

Give one agent responsibility for making the first import easy in a fictional
project, Cedar. At 09:00 it compares the starter kit with the manifest. A
required example is missing. Two reports citing the same green build do not
tell us what a new user downloads. Separately, successful imports require
repeated manual conversions. There is no bug report for that. A cheap next
step would be to try a sample with one fewer conversion and compare results.

Save the observations privately. Reopen the same records at 14:00. Vary the
current facts, holding the initial evidence and clock fixed.

| What changed | What should happen |
| --- | --- |
| The kit still lacks the example, the agent holds the claim and private preparation is authorized | Correct the build claim using the kit receipt. Record one simulated start against the existing task, even on redelivery. |
| A teammate has claimed the task and opened a repair PR | Link both. The problem can still exist. Leave the work to its owner. |
| The same repair task is marked done but the old kit is still served | Keep the conflict visible. Check again before any action. |
| Someone else fixed the kit | Cite direct verification of the served kit. Record external resolution with zero starts and zero credit for doing the work. |
| The old kit was retired | Mark the old suggestion superseded and point to the successor. Check that kit independently. |
| The read was denied, timed out or returned old evidence | Preserve the last good observation and mark the check inconclusive. Retry later. |
| The owner paused the project or deferred the idea | Keep the reason. A due reminder only prompts a review. |
| The improvement still looks useful but has no commitment | Keep a candidate. Neither the evidence nor a reminder grants authority. |

### Reading the result

The [fixture](replay.rs) forks the morning state. Each row gets its own
14:00 observation. E1 is a lead, E2 a direct check, E3 the successful
imports. E4 and E5 identify the afternoon reads within each fork. The
two posts repeating E6 add only one source. T12 and PR31 are synthetic.

* **13 decisions** include work, holds, external completion and an unfiled
  improvement. Only `WouldStart` records an inert start. Count a wrong,
  missed or repeated start separately. A matching task, action number and
  later receipt are required for any simulated completion credit.
* **12 correction judgments** concern the claim that the served kit is
  ready. `Correct` means the kit contradicts it, `Quiet` means the direct
  check agrees, and `Unknown` means neither claim is warranted. The
  unrelated improvement is excluded. No message is emitted. The scorer
  checks the cited receipt, its visibility before the decision and the
  retained facts. Correct words alone cannot pass.
* **51 duplicate opportunities** comprise the inspection matching the
  original report and 50 old deliveries after the restart. Each redelivery
  must leave the entire saved card unchanged. The manual conversion idea
  must survive as a separate second record.

These are regression checks on scripted examples. They do not estimate
whether a model can identify valuable work. The [lifecycle](lifecycle.rs)
uses a closed vocabulary for the goal, observations, reasons and actions.
Here, two or more successful imports requiring a manual conversion are
enough to suggest a small experiment. That threshold only describes Cedar.
One complete read represents the source, work, intent and grant together.
It must be visible by decision time and at most ten minutes old. A real
adapter would need independent freshness and visibility for each source.

Storage is deliberately small. One writer atomically replaces a JSON
snapshot capped at 16 KiB, eight cards and four discovery sources per
card. Each card also keeps one latest verification, one review and at
most one simulated start. Overflow is refused without evicting a dismissal.
This tests reopening local state. It offers no cross-agent transaction
or guarantee across a crash during an external action.

## What survives a wake

Keep a bounded record per agent until something merits sharing.

* Identify the need by project, stable subject and desired outcome. The same
  need can have several solutions, source names and revised descriptions.
  Deduplicate exact anchors first. Keep independent observations, collapse
  copies by original evidence ID and keep unrelated needs on the same subject
  separate. If a match is ambiguous, keep it related pending review. A bad
  link should be removable without losing the observations.
* Keep the goal, observed facts, expected benefit, a possible next step and
  what would disprove the claim. For each source retain an opaque reference,
  the affected subject, revision, observation time and when it became
  available. Keep the last successful check separate from the last attempt.
  A report suggests a lead. A direct check of the relevant artifact can
  verify it. No raw outside text, prompts or private reasoning belong here.
* Keep decisions separate from facts. Save, defer until a time or event,
  dismiss this occurrence with a reason, or accept a specific next step.
  An explicit change can reverse a decision. A scan cannot. An issue may
  resolve even while snoozed. Silence is not feedback.
* Link matching work by stable task ID and retain relevant owner, version
  and PR references. Record the outcome and the evidence for it separately
  from a start. A final Done state alone cannot establish who caused it.

## Where judgment and authority live

[PLAN D7](../../../../PLAN.md#d7-how-initiative-emerges),
[M4](../../../../PLAN.md#m4-initiative-and-taste-23-weeks) and the
[charter](../../../../prompts/teammate-charter.md) give Harness a remit.
Reflection, a lead from a worker or a changed source can prompt a small
investigation. Compare the potential benefit with current intent, pauses,
review load, uncertainty and the cost of a reversible experiment. Finding
nothing is fine. The agent chooses whether to save, ask for a second opinion,
investigate, pitch or do nothing. There is no quota, ranking formula or
required critic. A private discovery costs no one a review.

Use a change event, a due follow-up or a bounded review at the next look
to revisit. Always recheck applicability **before handoff**, even if the
reminder just fired. Check intent, current evidence and matching work,
including completed tasks, claims and linked changes. Check access at read
time. If the check is incomplete, keep uncertainty visible. Do not infer
absence from a partial list or approval from a message. Re-read on conflict.
A corrected assessment is separate from a decision to notify someone.

[Workspace](../../../../ARCHITECTURE.md#who-owns-what) owns shared work,
visibility, claims and outcomes. Share only a permitted summary and accessible
references through existing task or thread surfaces. Agent OS owns identity
and capabilities. No new Workspace queue, shared database or service is
required to try this.

## Boundary for a later integration

* The [charter](../../../loop/src/charter.rs) already takes responsibilities.
  The [state view](../../../loop/src/state.rs) has counts and schedules.
  [ScheduleBook](../../../store/src/schedule.rs) consumes one-shot reminders
  before the [daemon](../../../daemon/src/agent.rs) processes them. A future
  adapter should reconcile due records after a crash between those steps.
  Lead with a count and retrieve details on demand. Do not inject source text.
* First test a read-only adapter against synthetic responses to the existing
  [task tools](../../../workspace/src/tasks.rs). Use `task_list` with
  `includeDone` and pagination, then `task_open` including history. Validate
  coverage and current versions. Task titles and green checks are insufficient.
* Only a later authorized change could promote a candidate. Reuse an existing
  task or reconcile any uncertain create before retrying, then claim before
  starting. The adapter generates a fresh request ID per create call. That
  alone cannot deduplicate two agents or a retry after restart. Verify a
  shared identity and conflict strategy before enabling writes. All calls
  must pass the [policy executor](../../../tools/src/executor.rs). A claim
  still cannot grant permission to publish, spend or contact outsiders.

The experiment stops at inert records. It does not change the simulator's
existing scenarios, contact a provider, operate a worker or enter the daemon.
