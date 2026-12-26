/-
A tool call that needs the owner's yes. What is promised, from the documentation and before looking at the code:

  README.md, "Asks first": a yes is for one exact call, and it happens once.
  docs/clients.md: a yes or no names the number of the call, and the first answer counts.
  docs/settings.md, `yes_within`: a question lapses.
  core/event.blood: `Started` is written before a call runs, so that nobody does it again after a crash.

`Run`, `Yes` and the four statements at the end of ApprovalProof.lean say that. `S`, `apply` and `step` are what
core/{apply,next,jobs}.blood and `Agent.run` in agent/live.blood do.
-/
import Machine
namespace Harness.Approval

inductive Phase
  | waiting | started | unread | done
  | held (until_ : Int)
  | allowed (until_ : Int)
  deriving Repr, DecidableEq

structure Call where
  n : Nat
  /-- Stands for the name and the arguments together. The bridge gives each its own number. -/
  what : Nat
  /-- It is `say`, which goes out again after a crash. -/
  say : Bool := false
  /-- The job of a part that asked for it, or 0. -/
  job : Nat := 0
  /-- The code of that job gets the result as it is. -/
  code : Bool := false
  phase : Phase := .waiting
  deriving Repr, DecidableEq

structure S where
  numbered : Nat := 0
  calls : List Call := []
  aside : List Call := []
  deriving Repr, DecidableEq

def Call.is (c : Call) (n : Nat) : Bool := c.n == n && c.phase != .done

/-- `set_phase` -/
def put (n : Nat) (p : Phase) : List Call → List Call := List.map fun c => if c.is n then { c with phase := p } else c

/-- A question that the owner was shown: this call, exactly this, until then. -/
structure Asked where
  n : Nat
  what : Nat
  until_ : Int
  deriving Repr, DecidableEq

/-- What the owner's answer about call `n` does to one that waits. -/
def hear (n : Nat) (yes : Bool) (c : Call) : Call :=
  match c.phase with
  | .held u => if c.n == n then { c with phase := if yes then .allowed u else .done } else c
  | _ => c

/-- What the owner is answering: all that waits under this number. -/
def answers (n : Nat) (aside : List Call) : List Asked :=
  aside.filterMap fun c => match c.phase with | .held u => if c.n == n then some { n, what := c.what, until_ := u } else none | _ => none

def gone (c : Call) : Bool := c.phase == .done

/-- `collect_for_jobs`. `jobs`: there are any. -/
def S.for_jobs (s : S) (jobs : Bool) : S :=
  if jobs then { s with calls := s.calls.filter fun c => c.job == 0 || !gone c, aside := s.aside.filter fun c => c.job == 0 || !gone c } else s

/-- `collect` -/
def S.collect (s : S) (jobs : Bool) : S :=
  let s := s.for_jobs jobs
  { s with calls := if s.calls.all gone then [] else s.calls, aside := s.aside.filter fun c => !gone c }

/-- A call that somebody wishes for: what, and whose. -/
structure Wish where
  what : Nat
  say : Bool := false
  job : Nat := 0
  code : Bool := false
  deriving Repr, DecidableEq

def number (from_ : Nat) : List Wish → List Call
  | [] => []
  | w :: ws => { n := from_ + 1, what := w.what, say := w.say, job := w.job, code := w.code } :: number (from_ + 1) ws

inductive Event
  | started (n : Nat)
  | fetched (n : Nat)
  | again (n : Nat)
  | finished (n : Nat)
  | held (n : Nat) (until_ : Int)
  | answered (n : Nat) (yes : Bool)
  /-- `job` is the one whose turn it is. -/
  | halted (job : Nat)
  /-- All others. They can bring calls, in the turn or beside it, and drop some. They touch no other call. -/
  | other (calls aside : List Wish) (dropped : List Nat)
  deriving Repr, DecidableEq

/-- `State.apply`, as far as it is about calls. -/
def apply (jobs : Bool) (s : S) : Event → S
  | .started n => { s with calls := put n .started s.calls, aside := put n .started s.aside }
  | .again n => { s with calls := put n .waiting s.calls, aside := put n .waiting s.aside }
  | .fetched n =>
    if s.calls.any (fun c => c.is n && c.code) || s.aside.any (fun c => c.is n && c.code) then
      ({ s with calls := s.calls.filter (·.n != n), aside := s.aside.filter (·.n != n) } : S).for_jobs jobs
    else { s with calls := put n .unread s.calls, aside := put n .unread s.aside }
  | .finished n => ({ s with calls := put n .done s.calls, aside := put n .done s.aside } : S).collect jobs
  | .held n u =>
    -- Words that a crash left beside the turn come first. There is never more than one with this number (`promised` needs that).
    if s.aside.any (fun c => c.n == n && c.phase == .waiting) then
      { s with aside := s.aside.map fun c => if c.n == n && c.phase == .waiting then { c with phase := .held u } else c }
    else match s.calls.find? (·.n == n) with
    | none => s
    | some c =>
      if c.phase == .done then s
      else if c.job != 0 then
        ({ s with calls := s.calls.eraseP (·.n == n), aside := s.aside ++ [{ c with phase := .held u }] } : S).for_jobs jobs
      else ({ s with calls := put n .done s.calls, aside := put n .done s.aside ++ [{ c with phase := .held u }] } : S).collect jobs
  | .answered n yes =>
    ({ s with aside := s.aside.map (hear n yes) } : S).collect jobs
  | .halted job =>
    let s := ({ s with calls := s.calls.map fun c => { c with phase := .done }
                       aside := s.aside.map fun c => if c.phase == .started then { c with phase := .done } else c } : S).collect jobs
    { s with aside := s.aside.filter fun c => job == 0 || c.job != job || !(c.phase matches .held _) }
  | .other calls aside dropped =>
    { numbered := s.numbered + calls.length + aside.length
      calls := s.calls.filter (fun c => !dropped.contains c.n) ++ number s.numbered calls
      aside := s.aside.filter (fun c => !dropped.contains c.n) ++ number (s.numbered + calls.length) aside }

/-- `State.recover`: what was running when it stopped has no known end, and words go out again. -/
def recover (jobs : Bool) (s : S) : S :=
  ((s.calls ++ s.aside).filter (·.phase == .started)).foldl
    (fun t c => apply jobs t (if c.say then .again c.n else .finished c.n)) s

/-! ### The program around it -/

/-- A tool that ran, or that may have. -/
structure Run where
  n : Nat
  what : Nat
  now : Int
  /-- The walls say that this needs a yes. -/
  needs : Bool
  /-- It changes nothing, so without a yes it isn't written down before. -/
  looks : Bool
  say : Bool
  deriving Repr, DecidableEq

structure World where
  mem : S := {}
  disk : S := {}
  /-- What the owner was asked, what they said yes to, and what ran. All three are ghosts: nothing takes them away. -/
  asked : List Asked := []
  yes : List Asked := []
  runs : List Run := []
  deriving Repr, DecidableEq

inductive Do
  /-- The owner answers. It can come at any time, twice, late, and for a call that isn't there. -/
  | answer (n : Nat) (yes : Bool)
  /-- `Agent.run` for a call that `next` gives. The walls say whether it needs a yes, each time anew. -/
  | run (n : Nat) (now : Int) (needs looks : Bool) (within : Int)
  /-- A result, or words from outside, or that time is up. -/
  | finish (n : Nat)
  | fetch (n : Nat)
  | halt (job : Nat)
  | other (calls aside : List Wish) (dropped : List Nat)
  | save
  | crash
  deriving Repr, DecidableEq

/-- Which call `next` gives to run, and whether with a yes. -/
def ready (s : S) (n : Nat) (now : Int) : Option (Call × Bool) :=
  match s.aside.find? (fun c => c.n == n && (c.phase == .waiting || c.phase matches .allowed _)) with
  | some c => match c.phase with
    | .allowed u => if now < u then some (c, true) else none
    | _ => some (c, false)
  | none => (s.calls.find? (fun c => c.n == n && c.phase == .waiting)).map (·, false)

/-- What the proof found missing in the code at 42abb6d. It is there now, so `{}` is the code as it is. -/
structure Code where
  /-- A call that needed a yes is written down before it runs, also if it only looks. -/
  looks : Bool := true
  deriving Repr, DecidableEq

/-- `jobs` is whether any job is there, which is no matter of this model and can be anything at any time. -/
def step (c : Code) (jobs : Bool) (w : World) : Do → Option World
  | .answer n yes =>
    some { w with mem := apply jobs w.mem (.answered n yes), yes := if yes then answers n w.mem.aside ++ w.yes else w.yes }
  | .run n now needs looks within =>
    match ready w.mem n now with
    | none => none
    | some (k, allowed) =>
      if needs && !allowed then
        let m := apply jobs w.mem (.held n (now + within))
        some { w with mem := m, disk := m, asked := { n, what := k.what, until_ := now + within } :: w.asked }
      else
        let runs := { n, what := k.what, now, needs, looks, say := k.say } :: w.runs
        if looks && !(c.looks && allowed) then some { w with runs }
        else
          let m := apply jobs w.mem (.started n)
          some { w with mem := m, disk := m, runs }
  | .finish n => some { w with mem := apply jobs w.mem (.finished n) }
  | .fetch n => some { w with mem := apply jobs w.mem (.fetched n) }
  | .halt job => some { w with mem := apply jobs w.mem (.halted job) }
  | .other calls aside dropped => some { w with mem := apply jobs w.mem (.other calls aside dropped) }
  | .save => some { w with disk := w.mem }
  | .crash => some { w with mem := recover jobs w.disk }

/-! ### What a run counts as -/

/-- This run used up a yes. -/
def Run.used (c : Code) (r : Run) (n : Nat) : Bool := r.n == n && r.needs && (c.looks || !r.looks)

/-- This one must not happen again. -/
def Run.once (c : Code) (r : Run) : Bool := !r.say && (!r.looks || c.looks && r.needs)

/-- A life. Nothing is assumed about it. -/
def run (c : Code) (w : World) : List (Bool × Do) → Option World
  | [] => some w
  | (jobs, d) :: ds => (step c jobs w d).bind (run c · ds)

end Harness.Approval
