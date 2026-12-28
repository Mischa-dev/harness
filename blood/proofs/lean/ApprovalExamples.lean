/-
Lives that show that `promised` says something, and the two that went wrong once.
`../traces/found_tests.blood` plays those with the real code.
-/
import ApprovalProof
import Lives
namespace Harness.Approval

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

/-! ### What was wrong -/

/-- **PA-1.** A call that needs a yes and only looks wasn't written down before it ran. One yes, and it ran twice. -/
def lookTwice : List Do := [.other [look] [] [], .run 1 0 true true 60, .answer 1 true, .save, .run 1 5 true true 60, .crash, .run 1 6 true true 60]
theorem look_twice : (run { looks := false } {} (lookTwice.map ((false, ·)))).map (fun w => (w.runs.length, w.yes.length)) = some (2, 1) := by decide +kernel
theorem look_twice_mended : ran {} (lookTwice.take 6) = some ([1], []) ∧ ran {} lookTwice = none := by decide +kernel

/-- **PA-2.** Words that the model wanted to send, beside another call. The owner says yes, the program is killed while they go
out, and it asks again. The turn still has a note under that number, that it was held back, and the question was taken for that
one's and dropped. So it asked, and asked again, and nothing else was ever done. Now the question waits, the other call has its
turn, and the yes counts. That this is so always is `asking_gets_somewhere` in Asking.lean. -/
def stuck : List Do := [.other [tell, buy] [] [], .run 1 0 true false 60, .answer 1 true, .run 1 5 true false 60, .crash, .run 1 6 true false 60]
theorem asked_again : ran {} stuck = some ([1], [(1, .done), (2, .waiting), (1, .held 66)]) := by decide +kernel
theorem goes_on : ran {} (stuck ++ [.run 2 7 false false 60, .answer 1 true, .run 1 8 true false 60, .finish 1, .finish 2]) = some ([1, 2, 1], []) := by decide +kernel

end Harness.Approval
