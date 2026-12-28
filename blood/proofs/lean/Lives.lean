/-
What the examples are written with, and what breaks a promise. It needs the models and none of the proofs, so that it can
also say of a model that was broken on purpose what goes wrong there.
-/
import Budget
import Approval
import Completion
import Authority
import Room
namespace Harness.Budget

/-- A limit of 100 a day, 10 for a call at most. The offset is Berlin's in winter, so days begin at 23:00 UTC. -/
def rules : Rules := { daily := 100#64, reserve := 10#64, offset := 60#32 }
def noon : W := 1000#64 * day + 39600000#64
def later (days : Nat) : W := noon + BitVec.ofNat 64 days * day

def facts (r : Option World) : Option (Nat × Nat × Nat × Nat) := r.map fun w => (w.real w.mem.epoch, w.mem.spent.toNat, w.mem.total.toNat, w.mem.epoch)

/-- Whether what a day may cost was kept by every allowance so far. -/
def over (M : Nat) (r : Option World) : Bool := match r with
  | none => false
  | some w => (List.range (w.mem.epoch + 2)).any fun e => decide (M < w.real e)

inductive Why | assumed | refused deriving DecidableEq

/-- Where a life can't go on, and whether that is because of an assumption or because the program says no. -/
def stop (c : Code) (g : Given) (M : Nat) : World → List Do → Nat → Option (Nat × Why)
  | _, [], _ => none
  | w, d :: ds, n => if !fair g M w d then some (n, .assumed) else match step c w d with
    | none => some (n, .refused)
    | some v => stop c g M v ds (n + 1)

/-- All of a day's money, a call at a time. -/
def tenCalls : List Do := (List.range 10).flatMap fun _ => [.ask noon noon rules 10, .reply noon 10#64]

end Harness.Budget
namespace Harness.Approval

def buy : Wish := { what := 1 }
def tell : Wish := { what := 2, say := true }
def look : Wish := { what := 3 }

/-- The numbers of what ran, and of what still waits. -/
def ran (c : Code) (life : List Do) : Option (List Nat × List (Nat × Phase)) :=
  (run c {} (life.map ((false, ·)))).map fun w => (w.runs.map (·.n), (w.mem.calls ++ w.mem.aside).map fun k => (k.n, k.phase))

/-- Asked at 0 with an hour to answer, yes, and done. -/
def yes : List Do := [.other [buy] [] [], .run 1 0 true false 60, .save, .answer 1 true, .run 1 5 true false 60]

/-- One of the statements of `promised`, or `one_yes`, isn't so. -/
def broken (life : List Do) : Bool := match run {} {} (life.map ((false, ·))) with
  | none => false
  | some w =>
    w.runs.any (fun r => r.needs && !w.yes.any fun y => y.n == r.n && y.what == r.what && decide (r.now < y.until_))
    || w.yes.any (fun y => !w.asked.contains y)
    || w.runs.any (fun r => decide (w.yes.countP (·.n == r.n) < w.runs.countP (·.used {} r.n)))
    || w.runs.any (fun r => decide (1 < w.runs.countP fun q => q.n == r.n && q.once {}))
    || w.mem.aside.any (fun k => decide (1 < (answers k.n w.mem.aside).length))

end Harness.Approval
namespace Harness.Completion

/-- The tests, and somebody's look at it. -/
def tests : Want := { name := 1, mark := 1 }
def looks : Want := { name := 2, mark := 1 }

/-- A turn begins with the work as `base`, for which these have to hold. -/
def turn (base : Nat) (wants : List Want := [tests]) : List Event := [.wants wants 1 base false, .begins 0]
/-- What a check found, for the `era`th goal there was. -/
def found (era : Nat) (o : Outcome) (subject : Nat) (name : Nat := 1) : Event := .checked era { name, mark := 1, subject, outcome := o }

/-- It says `verified`, and it isn't so. -/
def lie (w : World) (e : Event) : Bool := match (apply w.s e).2, w.s.goal with
  | some l, some g => l.verdict = .verified && !(l.subject ≠ 0 && e = .looked l.subject g.policy && g.wants.any (·.must) && g.wants.all fun x => !x.must ||
      w.seen.any (fun f => f.era = g.era && f.name = x.name && f.mark = x.mark && f.subject = l.subject && f.outcome = .passed) && !w.bad.contains (x.name, x.mark, l.subject))
  | some _, none => true
  | _, _ => false

def lies (w : World) : List Event → Bool
  | [] => false
  | e :: es => lie w e || lies (w.step e) es

/-- What it said, the newest first, and how it says that the work is. -/
def saw (life : List Event) : Option (List (Verdict × Nat) × Option Verdict) := (run {} life).map fun w => (w.said.map fun l => (l.verdict, l.subject), w.s.goal.map (·.last))

end Harness.Completion
