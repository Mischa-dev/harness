/-
Lives that show that `kept` says something, and lives that break the limit as soon as one of the four changes, or the
assumption about prices, is taken away. All are worked out by the kernel. `../traces/found_tests.blood` plays them with the real code.
-/
import TotalProof
import Lives
namespace Harness.Budget

/-! ### Good lives -/

/-- A day's work: a call, a lost connection that counts in full, readers, a worker that gives back most, a cut call. -/
def goodDay : List Do :=
  [.ask noon noon rules 7, .reply noon 7#64, .save,
   .ask noon noon rules 10, .fail noon false,
   .helpers noon noon rules [3, 10], .helped noon 60#32, .unheard,
   .hire noon noon rules 1 30#64 12, .save, .returned noon 1 12#64,
   .ask noon noon rules 4, .cut noon 6#64, .halt noon, .save]

/-- 7, 10, 3 + 10 (one helper wasn't heard, and counts in full), 12, and 6 for a call that took 4. -/
theorem good_day : facts (run {} {} 100 {} goodDay) = some (46, 48, 48, 1) := by decide +kernel

/-- Nothing more goes out when it's used up. -/
theorem used_up : facts (run {} {} 100 {} tenCalls) = some (100, 100, 100, 1) := by decide +kernel
theorem no_more : stop {} {} 100 {} (tenCalls ++ [.ask noon noon rules 10]) 0 = some (20, .refused) := by decide +kernel
theorem no_worker : stop {} {} 100 {} (tenCalls ++ [.hire noon noon rules 1 1#64 1]) 0 = some (20, .refused) := by decide +kernel

/-- The next day begins with nothing spent, and so does the owner's yes to go on. -/
theorem next_day : facts (run {} {} 100 {} (tenCalls ++ [.ask (later 1) (later 1) rules 9, .reply (later 1) 9#64])) = some (9, 9, 109, 2) := by decide +kernel
theorem goes_on : facts (run {} {} 100 {} (tenCalls ++ [.resume noon true, .ask noon noon rules 9, .reply noon 9#64])) = some (9, 9, 109, 2) := by decide +kernel

/-- A crash while a call runs: it counts in full, and there is still the rest to use. -/
theorem crash_in_a_call : facts (run {} {} 100 {} [.ask noon noon rules 4, .crash, .ask noon noon rules 5, .reply noon 5#64])
    = some (9, 15, 15, 1) := by decide +kernel

/-- A crash before what a call took was saved: it counts as the most, not twice. -/
theorem crash_after_a_reply : facts (run {} {} 100 {} [.ask noon noon rules 4, .reply noon 4#64, .crash]) = some (4, 10, 10, 1) := by decide +kernel

/-- Midnight comes between the decision and the event: the worker is paid from the day it was decided on, if that has begun. -/
def midnight : W := 1000#64 * day + 82800000#64
def beforeMidnight : W := midnight - 1#64
theorem hired_at_midnight : facts (run {} {} 100 {} [.ask noon noon rules 5, .reply noon 5#64, .hire beforeMidnight midnight rules 1 80#64 80])
    = some (85, 85, 85, 1) := by decide +kernel
/-- One that is hired after it is paid from the new day. -/
theorem hired_after_midnight : facts (run {} {} 100 {} [.ask noon noon rules 5, .reply noon 5#64, .hire midnight midnight rules 1 80#64 80])
    = some (80, 80, 85, 2) := by decide +kernel

/-! ### What was wrong, and what each change is for -/

/-- **PB-1.** The clock was a day ahead for one event, and is right again. Every call found a fresh day. -/
def clockBehind : List Do :=
  .ask (later 1) (later 1) rules 10 :: .reply (later 1) 10#64
    :: (List.range 12).flatMap fun _ => [.ask noon noon rules 10, .reply noon 10#64]
theorem clock_behind : over 100 (run { clock := false } {} 100 {} clockBehind) := by decide +kernel
theorem clock_behind_mended : stop {} {} 100 {} clockBehind 0 = some (20, .refused) := by decide +kernel

/-- The same without any clock being wrong: the owner flies west over midnight and back, and was given three days for two. -/
def east (o : BitVec 32) : List Do := (List.range 6).flatMap fun _ => [.ask midnight midnight { rules with offset := o } 10, .reply midnight 10#64]
def travels : List Do := east 60#32 ++ east 0#32 ++ east 60#32
theorem travels_west : ((run { clock := false } {} 100 {} travels).map fun w => (w.mem.epoch, w.realTotal)) = some (3, 180) := by decide +kernel
theorem travels_west_mended : stop {} {} 100 {} travels 0 = some (20, .refused) := by decide +kernel

/-- **PB-2.** A model call before midnight, workers after it: they were charged to the day that is over. -/
def hireAfterMidnight : List Do :=
  [.ask noon noon rules 1, .reply noon 1#64,
   .hire (later 1) (later 1) rules 1 80#64 80, .hire (later 1) (later 1) rules 2 80#64 80, .hire (later 1) (later 1) rules 3 80#64 80]
theorem hire_after_midnight : over 100 (run { hire := false } {} 100 {} hireAfterMidnight) := by decide +kernel
theorem hire_after_midnight_mended : stop {} {} 100 {} hireAfterMidnight 0 = some (3, .refused) := by decide +kernel

/-- **PB-3.** A worker is out when the owner gives a fresh allowance. What it left was taken off that one. -/
def resumeWithWorker : List Do :=
  [.ask noon noon rules 1, .reply noon 1#64, .hire noon noon rules 1 80#64 1, .resume noon true]
    ++ (List.range 8).flatMap (fun _ => [.ask noon noon rules 10, .reply noon 10#64])
    ++ [.returned noon 1 1#64]
    ++ (List.range 7).flatMap (fun _ => [.ask noon noon rules 10, .reply noon 10#64])
theorem resume_with_worker : over 100 (run { resume := false } {} 100 {} resumeWithWorker) := by decide +kernel
theorem resume_with_worker_mended : stop {} {} 100 {} resumeWithWorker 0 = some (25, .refused) := by decide +kernel

/-- **PB-4.** Workers didn't ask what is left of the limit for all of a life. -/
def smallLife : Rules := { rules with total := 50#64 }
def hirePastTotal : List Do := [.ask noon noon smallLife 10, .reply noon 10#64, .hire noon noon smallLife 1 80#64 80]
theorem hire_past_total : ((run { total := false } {} 100 {} hirePastTotal).map fun w => (w.realTotal, w.mem.total.toNat)) = some (90, 90) := by decide +kernel
theorem hire_past_total_mended : stop {} {} 100 {} hirePastTotal 0 = some (2, .refused) := by decide +kernel

/-- **PB-5.** What is set aside is less than a call costs, by one part. This stays an assumption of the proof. That the real
prices keep to it is `reserve_covers` in Prices.lean. -/
def dearCalls : List Do := (List.range 9).flatMap (fun _ => [.ask noon noon rules 10, .reply noon 10#64]) ++ [.ask noon noon rules 11, .reply noon 11#64]
theorem dear_calls : over 100 (run {} { prices := false } 100 {} dearCalls) := by decide +kernel

end Harness.Budget
