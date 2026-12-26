/-
When the harness says that work is `verified`. What is promised, from docs/proof.md and before looking at the code:

  It says so only if everything that must hold was seen to hold, for exactly the work and the rules that there are now.
  Checking the same work again until it passes doesn't take back that it failed.
  What the owner accepts stays what it was found to be.
  Whoever did the work can't say that it is verified.
  A turn isn't held for ever: it is sent back three times at most, and looked at again three times at most.

`verified_means`, `only_looking_says`, `accepting_changes_nothing`, `words_change_nothing` and `the_turn_ends` in
CompletionProof.lean say that. `prove` and the rest here are what core/proof.blood does. A digest, a name and a text are
numbers, and 0 is the empty one.
-/
namespace Harness.Completion

inductive Outcome | opened | passed | failed | unclear | waits
  deriving Repr, DecidableEq

inductive Verdict | opened | verified | failed | unclear | stale | unasked | waits
  deriving Repr, DecidableEq

structure Want where
  name : Nat
  mark : Nat
  must : Bool := true
  outcome : Outcome := .opened
  subject : Nat := 0
  failed : List Nat := []
  deriving Repr, DecidableEq

def Want.known (w : Want) (subject : Nat) : Outcome :=
  if w.failed.contains subject then .failed else if w.subject = subject then w.outcome else .opened

/-- `Verdict.with`: one more that has to hold. Compiled.lean has the same of the compiled code. -/
def Verdict.also (all : Verdict) (o : Outcome) : Verdict :=
  match o with
  | .passed => all
  | .failed => .failed
  | .unclear => if all = .failed then all else .unclear
  | .opened => if all = .failed ∨ all = .unclear then all else .stale
  | .waits => if all = .verified then .waits else all

structure Goal where
  era : Nat
  first : Nat := 0
  wants : List Want
  policy : Nat
  base : Nat
  asked : Bool := false
  claim : Option Nat := none
  subject : Nat := 0
  refused : Nat := 0
  last : Verdict := .opened
  looks : Nat := 0
  returns : Nat := 0
  waits : Bool := true
  live : Bool := false
  orders : List Nat := []
  fresh : List Nat := []
  again : Bool := false
  accepted : Option Nat := none
  deriving Repr, DecidableEq

/-- `Goal.verdict` -/
def Goal.verdict (g : Goal) (subject policy : Nat) : Verdict :=
  if !g.wants.any (·.must) then .unasked
  else if subject = 0 then .unclear
  else if policy ≠ g.policy then .stale
  else g.wants.foldl (fun all w => if w.must then all.also (w.known subject) else all) .verified

def mostFailed : Nat := 64
def mostReturns : Nat := 3
def mostLooks : Nat := 3

inductive Next | look | back | leave
  deriving Repr, DecidableEq

/-- `Verdict.next`. Compiled.lean has the same of the compiled code. -/
def Verdict.next (v : Verdict) (quiet same may : Bool) (looks returns : Nat) : Next :=
  if quiet then .leave
  else if v = .stale ∧ same ∧ looks < mostLooks then .look
  else if v = .failed ∧ may ∧ returns < mostReturns then .back
  else .leave

structure S where
  goal : Option Goal := none
  /-- The job of a part that runs the open turn, or 0 if the model does. -/
  turn : Option Nat := none
  /-- Workers are at it. -/
  busy : Bool := false
  deriving Repr, DecidableEq

/-- What was found about one thing on one version of the work. -/
structure Found where
  name : Nat
  mark : Nat
  subject : Nat
  outcome : Outcome
  deriving Repr, DecidableEq

inductive Event
  | wants (wants : List Want) (policy subject : Nat) (asked : Bool)
  | required (lines : List Nat)
  | checked (era : Nat) (found : Found)
  | judged (check : Nat) (yes : Bool)
  | accepted (why : Nat)
  | looked (subject policy : Nat)
  /-- A turn begins: `State.aim`. -/
  | begins (job : Nat)
  /-- It means to end with these words, or a part's code does: `State.finish`. -/
  | finish (words : Nat)
  /-- It ends in some other way, or is set aside. -/
  | ends
  | workers (busy : Bool)
  /-- One that was set aside goes on. -/
  | wakes (job : Nat)
  /-- The part that ran the open turn stopped, or another one runs it now. -/
  | becomes (job : Nat)
  | halted
  | parted
  | other
  deriving Repr, DecidableEq

/-- The line that only the harness writes, and the words that it goes out with. `opened` is "not yet". -/
structure Line where
  verdict : Verdict
  subject : Nat
  words : Option Nat
  deriving Repr, DecidableEq

def Goal.goes_on (g : Goal) : Bool := g.subject = 0 && g.policy ≠ 0
def Goal.orders_of (g : Goal) (now : Bool) : List Nat := (if now || g.waits || g.goes_on then g.orders else []) ++ g.fresh

/-- What failed before stays failed if the owner asks for more in the middle of a turn, or if workers had it in between. -/
def Want.carry (old : List Want) (w : Want) : Want :=
  old.foldl (fun w x => if x.name = w.name ∧ x.mark = w.mark then { w with failed := x.failed } else w) w

def Want.checked (f : Found) (w : Want) : Want :=
  if w.name ≠ f.name ∨ w.mark ≠ f.mark ∨ mostFailed ≤ w.failed.length then w
  else { w with failed := if f.outcome = .failed ∧ ¬ w.failed.contains f.subject then w.failed ++ [f.subject] else w.failed
                outcome := f.outcome, subject := f.subject }

/-- Whether the owner's word on `check` is about this one, for the work as it was told. -/
def Want.asks (check subject : Nat) (w : Want) : Bool := w.name = check && w.known subject = .waits

def Want.judged (check subject : Nat) (yes : Bool) (w : Want) : Want :=
  if w.asks check subject then
    { w with outcome := if yes then .passed else .failed, failed := if yes then w.failed else w.failed ++ [subject] }
  else w

/-- `.Wants`: what has to hold from here on. `now`: it is for the turn that is open and has had something to hold. -/
def Goal.renew (o : Goal) (now : Bool) (wants : List Want) (policy subject : Nat) (asked : Bool) : Goal :=
  let orders := o.orders_of now
  { era := o.era + 1
    first := if o.goes_on then o.first else o.era + 1
    wants := if now || o.goes_on then wants.map (Want.carry o.wants) else wants
    policy
    base := if o.goes_on then o.base else subject
    asked := (if o.goes_on then asked || o.asked else asked) || !orders.isEmpty
    orders
    looks := if now then o.looks else 0
    returns := if now then o.returns else 0
    refused := if now || o.goes_on then o.refused else 0 }

/-- `.Looked`, when a turn means to end. -/
def Goal.look (g : Goal) (turn : Option Nat) (busy : Bool) (words subject policy : Nat) : S × Option Line :=
  let v := g.verdict subject policy
  let quiet := subject = g.base && subject ≠ 0 && !g.asked || v = .unasked
  match v.next quiet (policy = g.policy) (turn = some 0 && g.refused ≠ subject) g.looks g.returns with
  | .look => ({ goal := some { g with last := v, looks := g.looks + 1 }, turn, busy }, none)
  | .back => ({ goal := some { g with last := v, claim := none, returns := g.returns + 1, refused := subject }, turn, busy }, none)
  | .leave =>
    ({ goal := some { g with last := if quiet then .opened else v, claim := none, subject, again := false }, turn := none, busy },
     if quiet then none else some { verdict := v, subject, words := some words })

/-- `State.prove`, `finish`, `aim` and `drop_claim`, and what the harness says of the work. -/
def apply (s : S) : Event → S × Option Line
  | .wants wants policy subject asked =>
    let new := match s.goal with
      | none => { era := 1, first := 1, wants, policy, base := subject, asked }
      | some o => o.renew (s.turn.isSome && o.live) wants policy subject asked
    ({ s with goal := some (if s.turn.isSome then { new with waits := false, live := true } else new) }, none)
  | .required lines =>
    let g := s.goal.getD { era := 0, wants := [], policy := 0, base := 0, waits := false }
    ({ s with goal := some { g with fresh := g.fresh ++ lines } }, none)
  | .checked era f =>
    ({ s with goal := s.goal.map fun g => if era = g.era then { g with wants := g.wants.map (Want.checked f) } else g }, none)
  | .judged check yes =>
    ({ s with goal := s.goal.map fun g =>
        { g with wants := g.wants.map (Want.judged check g.subject yes), again := g.again || g.wants.any (Want.asks check g.subject) } }, none)
  | .accepted why =>
    ({ s with goal := s.goal.map fun g =>
        if s.turn = none ∧ g.subject ≠ 0 ∧ g.last ≠ .opened ∧ g.last ≠ .verified then { g with accepted := some why } else g }, none)
  | .looked subject policy =>
    match s.goal with
    | none => (s, none)
    | some g => match g.claim with
      | some words => g.look s.turn s.busy words subject policy
      | none =>
        if g.again then
          let v := g.verdict subject policy
          ({ s with goal := some { g with again := false, last := v, accepted := if g.subject ≠ subject then none else g.accepted, subject } },
           some { verdict := v, subject, words := none })
        else (s, none)
  | .begins job => ({ s with goal := s.goal.map fun g => { g with live := g.waits, waits := false }, turn := some job }, none)
  | .finish words =>
    match s.turn, s.goal with
    | some _, some g =>
      if !g.live then ({ s with turn := none }, none)
      else if s.busy then ({ s with turn := none }, if g.wants.any (·.must) then some { verdict := .opened, subject := 0, words := some words } else none)
      else ({ s with goal := some { g with claim := some words } }, none)
    | _, _ => ({ s with turn := none }, none)
  | .ends => ({ s with turn := none }, none)
  | .workers busy => ({ s with busy }, none)
  | .wakes job => ({ s with turn := some job }, none)
  | .becomes job => ({ s with turn := s.turn.map fun _ => job }, none)
  | .halted => ({ s with goal := s.goal.map fun g => { g with claim := none, subject := if g.subject = 0 then g.base else g.subject }, turn := none }, none)
  | .parted => ({}, none)
  | .other => (s, none)

/-- `State.claims`: somebody has to look at the work before anything else happens. -/
def S.claims (s : S) : Bool := match s.goal with
  | none => false
  | some g => if s.turn.isSome then g.claim.isSome else g.again

/-! ### Its history -/

/-- A finding, and the turn's count that it was for. -/
structure Seen extends Found where
  era : Nat
  /-- The owner said so, about work that was told. -/
  owner : Bool := false
  deriving Repr, DecidableEq

structure World where
  s : S := {}
  /-- ghost: all that was ever found for the goal that there was then -/
  seen : List Seen := []
  /-- ghost: what has failed for something that has had to hold ever since -/
  bad : List (Nat × Nat × Nat) := []
  /-- ghost: what the harness said -/
  said : List Line := []
  deriving Repr, DecidableEq

/-- What an event says about the goal that there is. -/
def news (s : S) : Event → List Seen
  | .checked era f => match s.goal with
    | some g => if era = g.era then [{ f with era }] else []
    | none => []
  | .judged check yes => match s.goal with
    | some g => (g.wants.filter (Want.asks check g.subject)).map fun w =>
        { name := w.name, mark := w.mark, subject := g.subject, outcome := if yes then .passed else .failed, era := g.era, owner := true }
    | none => []
  | _ => []

/-- Whether a goal for the next turn, or for the rest of this one, goes on with the work of the one that there is. -/
def S.same_work (s : S) (o : Goal) : Bool := (s.turn.isSome && o.live) || o.goes_on

/-- A new goal starts anew, but for what went on having to hold for the same work. -/
def kept (s : S) (bad : List (Nat × Nat × Nat)) : Event → List (Nat × Nat × Nat)
  | .wants wants _ _ _ => match s.goal with
    | some o => if s.same_work o then
        bad.filter fun b => o.wants.any (fun x => x.name = b.1 ∧ x.mark = b.2.1) && wants.any (fun w => w.name = b.1 ∧ w.mark = b.2.1) else []
    | none => []
  | .parted => []
  | _ => bad

def World.step (w : World) (e : Event) : World :=
  let (s, line) := apply w.s e
  let n := news w.s e
  { s, seen := n ++ w.seen
    bad := (n.filter fun f => f.outcome = .failed).map (fun f => (f.name, f.mark, f.subject)) ++ kept w.s w.bad e
    said := line.toList ++ w.said }

/-- What has to hold is written down before anybody has looked, turns come one after the other, and while words wait for
somebody to look at the work, nothing else ends the turn: `next` has nothing but `.Prove` then. -/
def fair (w : World) : Event → Bool
  | .wants wants _ _ _ => wants.all fun x => x = { name := x.name, mark := x.mark, must := x.must }
  | .begins _ | .wakes _ => w.s.turn.isNone
  | .ends | .finish _ => !w.s.claims
  | _ => true

def run (w : World) : List Event → Option World
  | [] => some w
  | e :: es => if fair w e then run (w.step e) es else none

/-- Whether this is somebody looking at the work because the open turn means to end. -/
def asked (w : World) : Event → Nat
  | .looked _ _ => if w.s.turn.isSome && w.s.claims then 1 else 0
  | _ => 0

/-- How often that happens before the turn ends. -/
def asks (w : World) : List Event → Nat
  | [] => 0
  | e :: es => asked w e + if (w.step e).s.turn.isSome then asks (w.step e) es else 0

end Harness.Completion
