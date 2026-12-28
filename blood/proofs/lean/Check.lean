/-
Has the proven models do what `traces` says the real core did, and compares. `lean --run Check.lean FILE`.
A line that differs is printed with what the model makes of it. Fails if there is one, or if there is nothing to compare.
-/
import Lean.Data.Json
import Budget
import Prices
import Approval
import Completion
import Authority
open Lean
namespace Harness.Check

abbrev Got := Except String

def field (j : Json) (i : Nat) : Got Json := j.getArrVal? i
def list {α} (f : Json → Got α) (j : Json) : Got (List α) := do (← j.getArr?).toList.mapM f
def word (j : Json) : Got W := return BitVec.ofInt 64 (← j.getInt?)
def zone (j : Json) : Got (BitVec 32) := return BitVec.ofInt 32 (← j.getInt?)

/-! ### Money -/

def worker (j : Json) : Got Budget.Worker := return { n := ← (← field j 0).getNat?, limit := ← word (← field j 1), day := ← word (← field j 2) }

def money (j : Json) : Got Budget.S := return {
  time := ← word (← field j 0), day := ← word (← field j 1), spent := ← word (← field j 2), total := ← word (← field j 3)
  reserved := ← word (← field j 4), asking := ← (← field j 5).getBool?, workers := ← list worker (← field j 6) }

/-- Without what the program doesn't know. -/
def bare (s : Budget.S) : Budget.S :=
  { s with epoch := 0, callCost := 0, callEpoch := 0, workers := s.workers.map fun w => { w with cost := 0, epoch := 0 } }

def moneyEvent (j : Json) : Got Budget.Event := do
  let a := field j
  match ← (← a 0).getStr? with
  | "asked" => return .asked (← word (← a 1)) (← zone (← a 2)) (← (← a 3).getBool?) 0
  | "drove" => return .drove (← zone (← a 1)) (← (← a 2).getBool?)
  | "replied" => return .replied (← word (← a 1))
  | "failed" => return .failed (← (← a 1).getBool?)
  | "cut" => return .cut (← word (← a 1))
  | "halted" => return .halted
  | "parted" => return .parted
  | "resumed" => return .resumed (← (← a 1).getBool?)
  | "spent" => return .spent (← word (← a 1)) (← zone (← a 2))
  | "hired" => return .hired (← (← a 1).getNat?) (← word (← a 2)) 0
  | "returned" => return .returned (← (← a 1).getNat?) (← word (← a 2))
  | "dismissed" => return .dismissed (← (← a 1).getNat?)
  | "other" => return .other
  | x => throw s!"no event {x}"

/-! ### Walls -/

def path (j : Json) : Got Authority.Path := list (·.getStr?) j

def policy (j : Json) : Got Authority.Policy := do
  let only ← match ← field j 1 with | .null => pure none | x => some <$> list path x
  let rule := fun (x : Json) => do return (⟨← (← field x 0).getStr?, ← list (·.getStr?) (← field x 1)⟩ : Authority.Rule)
  return { guarded := ← list path (← field j 0), only, secret := ← list path (← field j 2), forbidden := ← list rule (← field j 3), asks := ← list (·.getStr?) (← field j 4) }

def decision (j : Json) : Got Authority.Decision := do
  match ← j.getStr? with
  | "allow" => return .allow
  | "asks" => return .asks
  | "deny" => return .deny
  | x => throw s!"no answer {x}"

def effect (j : Json) : Got Authority.Effect := do
  let a := field j
  let place := fun (x : Json) => match x with | .null => (pure none : Got (Option Authority.Path)) | x => some <$> path x
  match ← (← a 0).getStr? with
  | "read" => return .read (← place (← a 1))
  | "write" => return .write (← place (← a 1))
  | "run" => return .run (← (← a 1).getStr?) (← list (·.getStr?) (← a 2))
  | "send" => return .send
  | "ask" => return .ask
  | "action" => return .action (← (← a 1).getStr?)
  | x => throw s!"no effect {x}"

/-! ### Calls -/

def phase (j : Json) : Got Approval.Phase := do
  match ← (← field j 0).getStr? with
  | "waiting" => return .waiting
  | "started" => return .started
  | "unread" => return .unread
  | "done" => return .done
  | "held" => return .held (← (← field j 1).getInt?)
  | "allowed" => return .allowed (← (← field j 1).getInt?)
  | x => throw s!"no phase {x}"

def call (j : Json) : Got Approval.Call := return {
  n := ← (← field j 0).getNat?, what := ← (← field j 1).getNat?, say := ← (← field j 2).getBool?
  job := ← (← field j 3).getNat?, code := ← (← field j 4).getBool?, phase := ← phase (← field j 5) }

def wish (j : Json) : Got Approval.Wish := return {
  what := ← (← field j 0).getNat?, say := ← (← field j 1).getBool?, job := ← (← field j 2).getNat?, code := ← (← field j 3).getBool? }

def calls (j : Json) : Got Approval.S := return {
  numbered := ← (← field j 0).getNat?, calls := ← list call (← field j 1), aside := ← list call (← field j 2) }

def callEvent (j : Json) : Got Approval.Event := do
  let a := field j
  let n : Got Nat := do (← a 1).getNat?
  match ← (← a 0).getStr? with
  | "started" => return .started (← n)
  | "fetched" => return .fetched (← n)
  | "again" => return .again (← n)
  | "finished" => return .finished (← n)
  | "held" => return .held (← n) (← (← a 2).getInt?)
  | "answered" => return .answered (← n) (← (← a 2).getBool?)
  | "halted" => return .halted (← n)
  | "other" => return .other (← list wish (← a 1)) (← list wish (← a 2)) (← list (·.getNat?) (← a 3))
  | x => throw s!"no event {x}"

/-! ### Work -/

def maybe {α} (f : Json → Got α) (j : Json) : Got (Option α) := match j with | .null => pure none | x => some <$> f x
def nat (j : Json) : Got Nat := j.getNat?
def flag (j : Json) : Got Bool := j.getBool?

/-- `Verdict.Open` is `Open`. -/
def last_name (j : Json) : Got String := return ((← j.getStr?).splitOn "." |>.getLastD "")

def outcome (j : Json) : Got Completion.Outcome := do
  match ← last_name j with
  | "Open" => return .opened
  | "Passed" => return .passed
  | "Failed" => return .failed
  | "Unclear" => return .unclear
  | "Waits" => return .waits
  | x => throw s!"no outcome {x}"

def verdict (j : Json) : Got Completion.Verdict := do
  match ← last_name j with
  | "Open" => return .opened
  | "Verified" => return .verified
  | "Failed" => return .failed
  | "Unclear" => return .unclear
  | "Stale" => return .stale
  | "Unasked" => return .unasked
  | "Waits" => return .waits
  | x => throw s!"no verdict {x}"

def want (j : Json) : Got Completion.Want := return {
  name := ← nat (← field j 0), mark := ← nat (← field j 1), must := ← flag (← field j 2), outcome := ← outcome (← field j 3)
  subject := ← nat (← field j 4), failed := ← list nat (← field j 5) }

def goal (j : Json) : Got Completion.S := do
  let all ← field j 2
  let a := field all
  let read : Got Completion.Goal := do return {
    era := ← nat (← a 0), first := ← nat (← a 1), wants := ← list want (← a 2), policy := ← nat (← a 3), base := ← nat (← a 4), asked := ← flag (← a 5)
    claim := ← maybe nat (← a 6), subject := ← nat (← a 7), refused := ← nat (← a 8), last := ← verdict (← a 9), looks := ← nat (← a 10)
    returns := ← nat (← a 11), waits := ← flag (← a 12), live := ← flag (← a 13), orders := ← list nat (← a 14), fresh := ← list nat (← a 15)
    again := ← flag (← a 16), accepted := ← maybe nat (← a 17) }
  return { turn := ← maybe nat (← field j 0), busy := ← flag (← field j 1), goal := ← match all with | .null => pure none | _ => some <$> read }

def goalEvent (j : Json) : Got Completion.Event := do
  let a := field j
  match ← (← a 0).getStr? with
  | "wants" =>
    return .wants (← list (fun w => return { name := ← nat (← field w 0), mark := ← nat (← field w 1), must := ← flag (← field w 2) }) (← a 1))
      (← nat (← a 2)) (← nat (← a 3)) (← flag (← a 4))
  | "required" => return .required (← list nat (← a 1))
  | "checked" =>
    let f ← a 2
    return .checked (← nat (← a 1)) ⟨← nat (← field f 0), ← nat (← field f 1), ← nat (← field f 2), ← outcome (← field f 3)⟩
  | "judged" => return .judged (← nat (← a 1)) (← flag (← a 2))
  | "accepted" => return .accepted (← nat (← a 1))
  | "looked" => return .looked (← nat (← a 1)) (← nat (← a 2))
  | "begins" => return .begins (← nat (← a 1))
  | "finish" => return .finish (← nat (← a 1))
  | "ends" => return .ends
  | "workers" => return .workers (← flag (← a 1))
  | "wakes" => return .wakes (← nat (← a 1))
  | "becomes" => return .becomes (← nat (← a 1))
  | "halted" => return .halted
  | "parted" => return .parted
  | "other" => return .other
  | x => throw s!"no event {x}"

/-! ### Comparing -/

/-- What kind of line it is, whether the state changed or the answer was yes, and what is wrong, if anything. -/
structure Verdict where
  kind : String
  counts : Bool
  wrong : Option String := none

def same {α} [DecidableEq α] [Repr α] (kind : String) (counts : Bool) (model real : α) : Verdict :=
  { kind, counts, wrong := if model = real then none else some s!"the model says {repr model}" }

/-- The code as it is. -/
def money_code : Budget.Code := {}

def judge (j : Json) : Got Verdict := do
  let a := field j
  let kind ← (← a 0).getStr?
  match kind with
  | "money" =>
    let s ← money (← a 1); let e ← a 3; let t ← money (← a 4)
    return same s!"money {← (← field e 0).getStr?}" (s ≠ { t with time := s.time }) (bare (Budget.apply money_code s (← word (← a 2)) (← moneyEvent e))) t
  | "money restarts" =>
    let s ← money (← a 1); let t ← money (← a 3)
    let m := bare (Budget.recover money_code s)
    return same kind s.asking { m with time := t.time } t
  | "room" =>
    let s ← money (← a 1); let now ← word (← a 2); let r ← a 3
    let r : Budget.Rules := { daily := ← word (← field r 0), total := ← word (← field r 1), reserve := ← word (← field r 2), offset := ← zone (← field r 3) }
    let real ← match ← a 4 with | .null => pure none | x => some <$> x.getBool?
    let model := Budget.admits money_code s r now r.reserve
    return same kind model ((real.map fun _ => model), Budget.left money_code s r now) (real, ← word (← a 5))
  | "hiring" =>
    let s ← money (← a 1); let now ← word (← a 2); let r ← a 3
    let r : Budget.Rules := { daily := ← word (← field r 0), total := ← word (← field r 1), reserve := ← word (← field r 2), offset := ← zone (← field r 3) }
    let limit ← word (← a 5); let may ← (← a 6).getBool?
    let hired := Budget.hiring money_code s now now r (← (← a 4).getNat?) limit 0
    return same s!"hiring, {if (dayOf now r.offset).sle s.day then "the same day" else "a new day"}" may (Budget.affords money_code s r now limit, bare hired) (may, ← money (← a 7))
  | "prices" =>
    let p ← list (·.getNat?) (← a 1); let context ← (← a 2).getNat?; let most ← (← a 3).getNat?
    let u ← list (·.getNat?) (← a 4); let cost ← (← a 5).getNat?; let reserve ← (← a 6).getNat?; let told ← (← a 7).getNat?; let aside ← (← a 8).getNat?
    let price : Budget.Price := ⟨p.getD 0 0, p.getD 1 0, p.getD 2 0, p.getD 3 0, p.getD 4 0, p.getD 5 0, p.getD 6 0⟩
    return same s!"prices, {if price.over = 0 then "one for all" else if context + most ≤ price.over then "never long" else "may be long"}{if told ≤ context + most then "" else ", more than allowed"}" (cost > 0) (price.cost ⟨u.getD 0 0, u.getD 1 0, u.getD 2 0, u.getD 3 0⟩, price.reserved context most, Budget.mostFor (price.reserved context most) (context + most) price.farIn (price.farOut most) told) (cost, reserve, aside)
  | "calls" =>
    let s ← calls (← a 2); let e ← a 3; let t ← calls (← a 4)
    return same s!"calls {← (← field e 0).getStr?}" (s ≠ t) (Approval.apply (← (← a 1).getBool?) s (← callEvent e)) t
  | "calls restart" =>
    let s ← calls (← a 2); let t ← calls (← a 3)
    return same kind (s ≠ t) (Approval.recover (← (← a 1).getBool?) s) t
  | "runs" =>
    let s ← calls (← a 1); let n ← (← a 3).getNat?
    let allowed ← (← a 5).getBool?
    return same s!"runs {if allowed then "with a yes" else "to be judged"}" true ((Approval.ready s n (← (← a 2).getInt?)).map fun r => (r.1.what, r.2)) (some (← (← a 4).getNat?, allowed))
  | "alone" =>
    let s ← calls (← a 1); let n ← (← a 3).getNat?
    let real ← match ← a 4 with | .null => pure none | x => some <$> (return (← (← field x 0).getNat?, ← (← field x 1).getBool?))
    let was := (s.aside.map fun c => (toString (repr c.phase)).splitOn " " |>.headD "").headD ""
    return same s!"alone, {was.splitOn "." |>.getLastD ""}" real.isSome ((Approval.ready s n (← (← a 2).getInt?)).map fun r => (r.1.what, r.2)) real
  | "goal" =>
    let s ← goal (← a 1); let e ← goalEvent (← a 2); let t ← goal (← a 3)
    let (m, line) := Completion.apply s e
    let word := fun (v : Completion.Verdict) => match v with | .verified => "verified" | .opened => "not yet" | _ => "not verified"
    -- `null`: there was nobody to tell it.
    let told ← maybe (list fun l => return (← (← field l 0).getStr?, ← nat (← field l 1))) (← a 4)
    let line := told.map fun _ => line.toList.map fun l => (word l.verdict, l.words.getD 0)
    let what := match told with | some ((w, _) :: _) => s!", and it says `{w}`" | _ => ""
    return same s!"goal {← (← field (← a 2) 0).getStr?}{what}" (s ≠ t) (m, line, m.claims) (t, told, ← flag (← a 5))
  | "walls" =>
    let p ← policy (← a 1); let e ← effect (← a 2)
    return same s!"walls {← (← field (← a 2) 0).getStr?}" (p.check e ≠ .allow) (p.check e) (← decision (← a 3))
  | "worker" =>
    -- Whether its agent may give it these places, and what it may do then.
    let p ← policy (← a 1); let given ← list path (← a 2); let e ← effect (← a 3)
    return same s!"worker {← (← field (← a 3) 0).getStr?}" (p.gives given) (p.gives given, (p.worker given).check e) (← (← a 4).getBool?, ← decision (← a 5))
  | "gate" =>
    let p ← policy (← a 1); let c : Authority.Call := { tool := ← (← a 2).getStr?, effects := ← list effect (← a 3), stands := ← (← a 4).getBool? }
    let yes ← (← a 5).getBool?
    return same s!"gate, {if yes then "with a yes" else if c.stands then "with one for good" else "without a yes"}" (p.goes c yes) (p.goes c yes) (← (← a 6).getBool?)
  | x => throw s!"no such line: {x}"

def main (args : List String) : IO UInt32 := do
  let [path] := args | IO.eprintln "Check.lean FILE"; return 2
  let mut wrong := 0
  let mut seen : Std.TreeMap String (Nat × Nat) := {}
  let mut at_ := 0
  let file ← IO.FS.Handle.mk path .read
  repeat
    let line ← file.getLine
    if line.isEmpty then break
    at_ := at_ + 1
    match Json.parse line >>= judge with
    | .error e => wrong := wrong + 1; if wrong ≤ 5 then IO.println s!"line {at_}: {e}\n  {line}"
    | .ok v =>
      let (n, m) := seen.getD v.kind (0, 0)
      seen := seen.insert v.kind (n + 1, m + if v.counts then 1 else 0)
      if let some w := v.wrong then
        wrong := wrong + 1
        if wrong ≤ 5 then IO.println s!"line {at_} differs: {line.trimRight}\n  {w}"
  for (k, n, m) in seen do IO.println s!"  {k}: {n} compared, {m} of them changed something or said yes"
  if wrong > 0 then IO.println s!"{wrong} of {at_} lines differ"; return 1
  -- A comparison in which some kind of step never did anything would say nothing about it.
  let idle := seen.toList.filter fun (k, _, m) => m == 0 && !["money other", "goal other", "alone, held", "alone, started", "alone, unread", "walls send"].contains k
  if at_ == 0 || !idle.isEmpty then IO.println s!"nothing happened in: {idle.map (·.1)}"; return 1
  return 0

end Harness.Check

def main := Harness.Check.main
