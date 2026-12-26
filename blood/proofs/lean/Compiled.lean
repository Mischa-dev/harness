/-
The arithmetic of Budget.lean is what the compiler made of core/. Core.lean has the functions as Blood hands them to
LLVM when it builds `harness` for shipping, and here they are the same as those of Machine.lean and Budget.lean, for
every input. So these can't drift apart: `check.py --code` makes Core.lean again from the code there is now.

`arg0_b` is the second of the fields of the first argument that are read, as they lie in memory. Which one that is, nobody has to say: the equations
hold only if it is the right one, since each field is used in its own way.
-/
import Machine
import Budget
import Core
namespace Harness.Compiled
open Harness

theorem bit (b : Bool) : (BitVec.ofBool b).getLsbD 0 = b := by cases b <;> rfl

theorem no_wrap (a b : W) (h : (a < b) = False) : a.usubOverflow b = false := by
  simp only [BitVec.usubOverflow, BitVec.lt_def, eq_iff_iff, iff_false] at *; simpa using h

theorem ult_is (a b : W) : a.ult b = decide (a < b) := by simp [BitVec.ult, BitVec.lt_def]

theorem smax_far (x : W) : smax x (0#64 - 9223372036854775807#64) = if x.slt 9223372036854775809#64 then 9223372036854775809#64 else x := by
  unfold smax
  have e : (0#64 - 9223372036854775807#64) = 9223372036854775809#64 := by decide
  rw [e]
  have k : (9223372036854775809#64 : W).toInt = -9223372036854775807 := by decide
  have m := x.le_toInt
  by_cases h : x.slt 9223372036854775809#64 = true
  · have : (9223372036854775809#64 : W).slt x = false := by
      simp only [BitVec.slt_eq_decide, k, decide_eq_true_eq, decide_eq_false_iff_not] at h ⊢; omega
    simp [h, this]
  · by_cases g : (9223372036854775809#64 : W).slt x = true
    · simp [h, g]
    · simp only [h, g, if_false, Bool.false_eq_true]
      simp only [BitVec.slt_eq_decide, k, decide_eq_true_eq] at h g
      exact BitVec.eq_of_toInt_eq (by omega)

/-- **C-CHANGED.** Never traps, and what LLVM was promised holds. -/
theorem changed_is (t x : W) : Core.changed (arg0 := t) (arg1 := x) = .is (changed t x) := by
  unfold Core.changed changed satAdd
  rw [smax_far]
  simp only [bit, Bool.cond_eq_ite, ult_is, most]
  by_cases p : (0#64).sle x = true
  · simp only [p, if_true]; by_cases h : t + x < t <;> simp [h]
  · simp only [p]
    have a : (0#64 : W).ssubOverflow 9223372036854775807#64 = false := by decide
    have b : (0#64 : W).ssubOverflow 9223372036854775809#64 = false := by decide
    have same : ∀ y : W, y.usubOverflow y = false := fun y => by simp [BitVec.usubOverflow]
    have less : ∀ y z : W, y < z → z.usubOverflow y = false := fun y z h => no_wrap z y (by simp [BitVec.lt_def] at *; omega)
    by_cases far : x.slt 9223372036854775809#64 = true
    · have c : (0#64 - 9223372036854775809#64 : W) = 9223372036854775807#64 := by decide
      simp only [far, a, b, c, same, umin, if_true, Bool.false_eq_true, if_false]
      by_cases h : 9223372036854775807#64 < t
      · have : ¬ t < 9223372036854775807#64 := by simp [BitVec.lt_def] at *; omega
        simp [h, this, less _ _ h]
      · by_cases g : t < 9223372036854775807#64
        · simp [h, g]
        · have : t = 9223372036854775807#64 := by apply BitVec.eq_of_toNat_eq; simp [BitVec.lt_def] at *; omega
          simp [this]
    · have d : (0#64 : W).ssubOverflow x = false := by
        have k : (9223372036854775809#64 : W).toInt = -9223372036854775807 := by decide
        have z : (0#64 : W).toInt = 0 := by decide
        have m := x.toInt_lt
        simp only [BitVec.slt_eq_decide, k, decide_eq_true_eq] at far
        simp only [BitVec.ssubOverflow, z]; simp; omega
      simp only [far, a, d, same, umin, Bool.false_eq_true, if_false]
      by_cases h : 0#64 - x < t
      · have : ¬ t < 0#64 - x := by simp only [BitVec.lt_def] at *; omega
        simp only [h, this, less _ _ h, decide_true, if_true, if_false, Bool.false_eq_true]
      · by_cases g : t < 0#64 - x
        · simp only [h, g, decide_false, if_true, if_false, Bool.false_eq_true]
        · have : 0#64 - x = t := by apply BitVec.eq_of_toNat_eq; simp only [BitVec.lt_def] at *; omega
          simp only [this, decide_false, Bool.false_eq_true, if_false, BitVec.lt_def, Nat.lt_irrefl]

/-- **C-SPEND.** `Budget.spend`: both sums stop at the most there is, nothing stays set aside, and the rest stays. -/
theorem spend_is (day spent total unasked x : W) :
    Core.spend (arg0_a := day) (arg0_b := spent) (arg0_c := total) (arg0_d := unasked) (arg1 := x)
      = .is (day, satAdd spent x, satAdd total x, 0#64, unasked) := by
  unfold Core.spend satAdd most
  simp only [bit, Bool.cond_eq_ite, ult_is]
  by_cases h : spent + x < spent <;> by_cases g : total + x < total <;> simp [h, g]

/-- **C-TURN.** `Budget.turn_to`, given a time in the owner's zone. -/
theorem turn_to_is (day spent total reserved unasked at_ : W) :
    Core.turn_to (arg0_a := day) (arg0_b := spent) (arg0_c := total) (arg0_d := reserved) (arg0_e := unasked) (arg1 := at_)
      = .is (if Budget.Code.counts {} day (at_.sdiv Harness.day) then (day, spent, total, reserved, unasked) else (at_.sdiv Harness.day, 0#64, total, reserved, 0#64)) := by
  unfold Core.turn_to Harness.day Budget.Code.counts
  simp only [bit, Bool.cond_eq_ite, if_true]
  by_cases h : (at_.sdiv 86400000#64).sle day <;> simp [h]

theorem zone_fits (o : BitVec 32) : (o.signExtend 64).smulOverflow 60000#64 = false := by
  have a := BitVec.toInt_signExtend_of_le (x := o) (v := 64) (by omega)
  have b := o.toInt_lt; have c := o.le_toInt
  simp only [BitVec.smulOverflow, a]
  have e : (60000#64 : W).toInt = 60000 := by decide
  rw [e]; simp; constructor <;> omega

/-- **C-DAY.** `day_of` is `dayOf`, or the sum is too large and the program stops. -/
theorem day_of_is (now : W) (offset : BitVec 32) :
    Core.day_of (arg1_a := offset) (arg0 := now)
      = if now.saddOverflow (ahead offset) then .trap else .is (dayOf now offset) := by
  unfold Core.day_of dayOf ahead day
  simp only [bit, Bool.cond_eq_ite, zone_fits]; simp

/-- What is taken off can't be more than there is, so LLVM's promise holds. -/
theorem rest_is (limit x : W) : (if limit < x then (if limit.usubOverflow limit = true then Core.End.poison else .is (limit - limit))
      else (if limit.usubOverflow x = true then .poison else .is (limit - x))) = .is (limit - umin x limit) := by
  have same : limit.usubOverflow limit = false := by simp [BitVec.usubOverflow]
  unfold umin
  by_cases h : limit < x
  · have : ¬ x < limit := by simp only [BitVec.lt_def] at *; omega
    simp [h, this, same]
  · rw [no_wrap limit x (by simp [h])]
    by_cases g : x < limit
    · simp [h, g]
    · have : x = limit := by apply BitVec.eq_of_toNat_eq; simp only [BitVec.lt_def] at *; omega
      simp [this]

/-- **C-MONEY.** `State.money` is `left`. -/
theorem money_is (s : Budget.S) (r : Budget.Rules) (now : W) (fits : now.saddOverflow (ahead r.offset) = false) :
    Core.money (arg0_a := s.day) (arg0_b := s.spent) (arg0_c := s.reserved)
      (arg1_a := r.daily) (arg1_b := r.offset) (arg2 := now) = .is (Budget.left {} s r now) := by
  unfold ahead at fits
  unfold Core.money Budget.left Budget.today Budget.Code.counts dayOf ahead day
  simp only [bit, Bool.cond_eq_ite, zone_fits, fits, ult_is, Bool.false_eq_true, if_false, decide_eq_true_eq, rest_is]
  unfold satAdd most
  split <;> rename_i d <;> simp only [d, if_true]
  · by_cases q : s.spent + s.reserved < s.spent <;> simp [q]
  · simp

/-- **C-BROKE.** `broke` says nothing (`None`, the large number) exactly where `admits` holds. Whether the provider refused
too often comes first, and then it says so without looking at the money. -/
theorem broke_is (s : Budget.S) (r : Budget.Rules) (now refused : W) (few : refused < 4#64)
    (fits : now.saddOverflow (ahead r.offset) = false) :
    Core.broke (arg0_a := s.day) (arg0_b := s.spent) (arg0_c := s.total) (arg0_d := refused)
      (arg1_a := r.daily) (arg1_b := r.reserve) (arg1_c := r.total) (arg1_d := r.offset) (arg2 := now)
      = .is (if Budget.admits {} s r now r.reserve then 13835058055282163712#64 else 0#64) := by
  unfold ahead at fits
  have few : (4#64).ule refused = false := by simp only [BitVec.ule, BitVec.lt_def] at *; simpa using few
  unfold Core.broke Budget.admits Budget.today Budget.Code.counts dayOf ahead day
  simp only [bit, Bool.cond_eq_ite, zone_fits, fits, few, ult_is, Bool.false_eq_true, if_false, decide_eq_true_eq]
  unfold satAdd most
  repeat' split
  all_goals simp_all

end Harness.Compiled
