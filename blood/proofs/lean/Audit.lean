/-
What every theorem here rests on, asked of Lean's kernel, for `check.py` to compare with what is allowed.
One line for each: its name and the axioms that it uses. `sorry` would be one of them, called `sorryAx`.
-/
import Lean
import TotalProof
import Mended
import Days
import BudgetExamples
import ApprovalExamples
import Compiled
open Lean

run_cmd
  let env ← getEnv
  let ours := [`Machine, `Sums, `Budget, `BudgetProof, `Days, `TotalProof, `Mended, `BudgetExamples, `Approval, `ApprovalProof, `ApprovalExamples, `Lives, `Core, `Compiled]
  let mut lines : Array String := #[]
  for (name, info) in env.constants.map₁.toList do
    let some i := env.getModuleIdxFor? name | continue
    unless ours.contains env.header.moduleNames[i.toNat]! do continue
    match info with
    | .thmInfo _ =>
      let used ← Elab.Command.liftCoreM (collectAxioms name)
      lines := lines.push s!"{name} {" ".intercalate (used.toList.map toString)}"
    | .axiomInfo _ | .opaqueInfo _ => lines := lines.push s!"{name} DECLARED"
    | _ => pure ()
  IO.println ("\n".intercalate (lines.qsort (· < ·)).toList)
