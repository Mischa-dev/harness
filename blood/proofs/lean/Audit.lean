/-
What every theorem here rests on, asked of Lean's kernel, for `check.py` to compare with what is allowed.
One line for each: its name, a number for what it says, and the axioms that it uses. `sorry` would be one of them, called `sorryAx`.
The number is of the statement and of every definition of ours that it goes back to. So nobody can add an
assumption, or change what a word in it means, and keep the number.
-/
import Lean
import TotalProof
import Days
import Prices
import BudgetExamples
import Asking
import ApprovalExamples
import CompletionExamples
import Compiled
import AuthorityProof
import RoomProof
open Lean

/-- The statement and the definitions below it, each once, in the order they are met. Of theorems only what they say. -/
partial def reach (env : Environment) (ours : Name → Bool) (e : Expr) (seen : NameSet × UInt64) : NameSet × UInt64 :=
  e.getUsedConstants.foldl (init := (seen.1, mixHash seen.2 e.hash)) fun (met, h) n =>
    if met.contains n || !ours n then (met, h) else
      match env.find? n with
      | some (.thmInfo i) => reach env ours i.type (met.insert n, h)
      | some i =>
        let s := reach env ours i.type (met.insert n, h)
        match i with
        | .inductInfo d => d.ctors.foldl (fun s c => match env.find? c with | some k => reach env ours k.type (s.1.insert c, s.2) | none => s) s
        | _ => match i.value? with | some v => reach env ours v s | none => s
      | none => (met, h)

run_cmd
  let env ← getEnv
  let ours := [`Machine, `Sums, `Budget, `BudgetProof, `Days, `TotalProof, `Prices, `BudgetExamples, `Approval, `ApprovalProof, `Asking, `ApprovalExamples, `Completion, `CompletionProof, `CompletionExamples, `Lives, `Core, `Compiled, `Authority, `AuthorityProof, `Room, `RoomProof]
  let mut lines : Array String := #[]
  let isOurs := fun n => match env.getModuleIdxFor? n with | some i => ours.contains env.header.moduleNames[i.toNat]! | none => false
  for (name, info) in env.constants.map₁.toList do
    unless isOurs name do continue
    match info with
    | .thmInfo t =>
      let used ← Elab.Command.liftCoreM (collectAxioms name)
      lines := lines.push s!"{name} {(Nat.toDigits 16 (reach env isOurs t.type ({}, 7)).2.toNat).asString} {" ".intercalate (used.toList.map toString)}"
    | .axiomInfo _ | .opaqueInfo _ => lines := lines.push s!"{name} 0 DECLARED"
    | _ => pure ()
  IO.println ("\n".intercalate (lines.qsort (· < ·)).toList)
