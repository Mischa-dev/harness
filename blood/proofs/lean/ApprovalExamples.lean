/-
Lives that show that `promised` says something, and what it can't say of the code as it is.
`../traces/found_tests.blood` plays the last two with the real code.
-/
import ApprovalProof
namespace Harness.Approval

def buy : Wish := { what := 1 }
def tell : Wish := { what := 2, say := true }
def look : Wish := { what := 3 }

/-- The numbers of what ran, and of what still waits. -/
def ran (c : Code) (life : List Do) : Option (List Nat × List (Nat × Phase)) :=
  (run c {} (life.map ((false, ·)))).map fun w => (w.runs.map (·.n), (w.mem.calls ++ w.mem.aside).map fun k => (k.n, k.phase))

/-- Asked at 0 with an hour to answer, yes, and done. -/
def yes : List Do := [.other [buy] [] [], .run 1 0 true false 60, .save, .answer 1 true, .run 1 5 true false 60]
theorem good_path : ran {} (yes ++ [.finish 1]) = some ([1], []) := by decide +kernel
theorem said_no : ran {} [.other [buy] [] [], .run 1 0 true false 60, .answer 1 false] = some ([], []) := by decide +kernel
theorem without_a_yes : ran {} [.other [buy] [] [], .run 1 0 true false 60, .run 1 5 true false 60] = none := by decide +kernel
theorem too_late : ran {} [.other [buy] [] [], .run 1 0 true false 60, .answer 1 true, .run 1 60 true false 60] = none := by decide +kernel

/-- The yes was saved, and the program killed before the call: it still runs, once. -/
theorem killed_before : ran {} [.other [buy] [] [], .run 1 0 true false 60, .answer 1 true, .save, .crash, .run 1 5 true false 60, .finish 1]
    = some ([1], []) := by decide +kernel
/-- The yes wasn't saved. The question is still there, and nothing ran. -/
theorem killed_early : ran {} [.other [buy] [] [], .run 1 0 true false 60, .answer 1 true, .crash] = some ([], [(1, .held 60)]) := by decide +kernel
/-- Killed while it ran. It isn't run again, and it can't be. -/
theorem killed_within : ran {} (yes ++ [.crash]) = some ([1], []) := by decide +kernel
theorem not_again : ran {} (yes ++ [.crash, .run 1 6 true false 60]) = none := by decide +kernel
/-- A second yes changes nothing. -/
theorem second_yes : ran {} (yes ++ [.answer 1 true, .run 1 6 true false 60]) = none := by decide +kernel
/-- Words go out again after a crash, and need a yes of their own again. -/
theorem words_again : ran {} [.other [] [tell] [], .run 1 0 true false 60, .answer 1 true, .run 1 5 true false 60, .crash,
    .run 1 6 true false 60, .answer 1 true, .run 1 7 true false 60, .finish 1] = some ([1, 1], []) := by decide +kernel

/-! ### What isn't so -/

/-- **PA-1.** A call that needs a yes and only looks isn't written down before it runs. One yes, and it runs twice. -/
def lookTwice : List Do := [.other [look] [] [], .run 1 0 true true 60, .answer 1 true, .save, .run 1 5 true true 60, .crash, .run 1 6 true true 60]
theorem look_twice : (run {} {} (lookTwice.map ((false, ·)))).map (fun w => (w.runs.length, w.yes.length)) = some (2, 1) := by decide +kernel
theorem look_twice_mended : ran { looks := true } (lookTwice.take 6) = some ([1], []) ∧ ran { looks := true } lookTwice = none := by decide +kernel

/-- **PA-2.** Words that the model wanted to send, beside another call. The owner says yes, the program is killed while they go
out, and it asks again. But the turn still has a note under that number, that it was held back, so the question is dropped, and
the call is still what comes next. It asks, and asks again, and nothing else is ever done. -/
def stuck : List Do := [.other [tell, buy] [] [], .run 1 0 true false 60, .answer 1 true, .run 1 5 true false 60, .crash]
theorem never_ends : ∃ w k, run {} {} (stuck.map ((false, ·))) = some w ∧ ∀ now, ready w.mem 1 now = some (k, false)
    ∧ ∀ u, apply false w.mem (.held 1 u) = w.mem := by
  refine ⟨_, _, rfl, fun now => ⟨rfl, fun u => rfl⟩⟩

end Harness.Approval
