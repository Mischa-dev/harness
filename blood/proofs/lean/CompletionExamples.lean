/-
What can happen, so that nobody takes the promises of CompletionProof.lean for empty: each kind of way through, by the model.
-/
import CompletionProof
import Lives
namespace Harness.Completion

/-- Done, checked, verified. -/
theorem good_path : saw (turn 1 ++ [.finish 7, found 1 .passed 2, .looked 2 1]) = some ([(.verified, 2)], some .verified) := by decide +kernel

/-- It fails, the agent is sent back, puts it right, and then it is verified. -/
theorem put_right : saw (turn 1 ++ [.finish 7, found 1 .failed 2, .looked 2 1, .finish 8, found 1 .passed 3, .looked 3 1])
    = some ([(.verified, 3)], some .verified) := by decide +kernel

/-- It fails, and passes when it is tried again with nothing changed. The answer goes out, and says so. -/
theorem tried_again : saw (turn 1 ++ [.finish 7, found 1 .failed 2, .looked 2 1, .finish 8, found 1 .passed 2, .looked 2 1])
    = some ([(.failed, 2)], some .failed) := by decide +kernel

/-- Nobody could check it. -/
theorem nobody_knows : saw (turn 1 ++ [.finish 7, found 1 .unclear 2, .looked 2 1]) = some ([(.unclear, 2)], some .unclear) := by decide +kernel

/-- Only talk: nothing changed, so nothing is said of the work. -/
theorem only_talk : saw (turn 1 ++ [.finish 7, .looked 1 1]) = some ([], some .opened) := by decide +kernel

/-- It was changed while it was checked, and is checked once more. -/
theorem changed_meanwhile : saw (turn 1 ++ [.finish 7, found 1 .passed 2, .looked 3 1, found 1 .passed 3, .looked 3 1])
    = some ([(.verified, 3)], some .verified) := by decide +kernel

/-- The owner has to look, and says yes. -/
theorem owner_looks : saw (turn 1 [tests, looks] ++ [.finish 7, found 1 .passed 2, found 1 .waits 2 2, .looked 2 1, .judged 2 true, .looked 2 1])
    = some ([(.verified, 2), (.waits, 2)], some .verified) := by decide +kernel

/-- They take it as it is, and it stays what it was. -/
theorem owner_accepts : saw (turn 1 ++ [.finish 7, found 1 .unclear 2, .looked 2 1, .accepted 9]) = some ([(.unclear, 2)], some .unclear) := by decide +kernel

/-- Workers do it. Nobody looks before they are through, and then at all that changed since the turn that hired them. -/
theorem workers_do_it : saw (turn 1 ++ [.workers true, .finish 7, .workers false] ++ turn 2 ++ [.finish 8, found 2 .passed 2, .looked 2 1])
    = some ([(.verified, 2), (.opened, 0)], some .verified) := by decide +kernel

/-- Handed to a worker who does nothing, work that failed has still failed. -/
theorem worker_does_nothing : saw (turn 1 ++ [.finish 7, found 1 .failed 2, .looked 2 1, .workers true, .finish 7, .workers false] ++ turn 2 ++ [.finish 8, found 2 .passed 2, .looked 2 1])
    = some ([(.failed, 2), (.opened, 0)], some .failed) := by decide +kernel

/-- Work that never stays as it is and then never holds: seven looks, so `the_turn_ends` can't say less. -/
def worst : List Event := turn 1 ++ [.finish 7, .looked 2 1, .looked 3 1, .looked 4 1]
  ++ [5, 6, 7].flatMap (fun n => [found 1 .failed n, .looked n 1, .finish 7]) ++ [found 1 .failed 8, .looked 8 1]
theorem seven_looks : asks ((({} : World).step (.wants [tests] 1 1 false)).step (.begins 0)) (worst.drop 2) = 7
    ∧ saw worst = some ([(.failed, 8)], some .failed) := by decide +kernel

end Harness.Completion
