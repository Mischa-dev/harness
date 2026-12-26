/-
Whole numbers as the program has them: 64 bits, `u64` and `i64` alike, told apart by the operation.
Whether these are what the compiler makes of core/ is proven in Compiled.lean.
-/
namespace Harness

abbrev W := BitVec 64

def most : W := BitVec.allOnes 64

/-- `std.u64.saturating_add` -/
def satAdd (a b : W) : W := if a + b < a then most else a + b
/-- `std.num.min<u64>` -/
def umin (a b : W) : W := if a < b then a else b
/-- `std.num.max<i64>` -/
def smax (a b : W) : W := if b.slt a then a else b

/-- `changed` in core/apply.blood: `by` is an `i64`. -/
def changed (total by_ : W) : W :=
  if (0#64).sle by_ then satAdd total by_
  else total - umin total (0#64 - smax by_ (0#64 - 9223372036854775807#64))

def day : W := 86400000#64

/-- Minutes east of UTC, an `i32`, in milliseconds. -/
def ahead (offset : BitVec 32) : W := offset.signExtend 64 * 60000#64

/-- `day_of` in core/next.blood, where the sum doesn't trap. -/
def dayOf (now : W) (offset : BitVec 32) : W := (now + ahead offset).sdiv day

theorem satAdd_nat (a b : W) : (satAdd a b).toNat = min (a.toNat + b.toNat) (2 ^ 64 - 1) := by
  unfold satAdd most
  have := a.isLt; have := b.isLt
  split <;> rename_i h <;> simp only [BitVec.lt_def, BitVec.toNat_add, BitVec.toNat_allOnes] at * <;> omega

theorem umin_nat (a b : W) : (umin a b).toNat = min a.toNat b.toNat := by
  unfold umin; split <;> rename_i h <;> simp only [BitVec.lt_def] at h <;> omega

theorem sle_zero (x : W) : (0#64).sle x = decide (x.toNat < 2 ^ 63) := by
  have := x.isLt
  rw [BitVec.sle_eq_decide, decide_eq_decide, BitVec.toInt_eq_toNat_cond x]
  have z : (0#64).toInt = 0 := by decide
  rw [z]; split <;> omega

/-- Adding. -/
theorem changed_up (t x : W) (h : x.toNat < 2 ^ 63) :
    (changed t x).toNat = min (t.toNat + x.toNat) (2 ^ 64 - 1) := by
  unfold changed; rw [sle_zero]; simp [h, satAdd_nat]

/-- Taking away, which stops at nothing. -/
theorem changed_down (t x : W) (h : x.toNat < 2 ^ 63) :
    (changed t (0#64 - x)).toNat = t.toNat - x.toNat := by
  have ht := t.isLt; have hx := x.isLt
  by_cases h0 : x.toNat = 0
  · have : x = 0#64 := BitVec.eq_of_toNat_eq (by simpa using h0)
    subst this
    have := changed_up t 0#64 (by simp)
    simp at this ⊢; omega
  · unfold changed; rw [sle_zero]
    have e : (0#64 - x).toNat = 2 ^ 64 - x.toNat := by simp; omega
    have hs : smax (0#64 - x) (0#64 - 9223372036854775807#64) = 0#64 - x := by
      unfold smax
      split
      · rfl
      · rename_i hh
        rw [BitVec.slt_eq_decide, BitVec.toInt_eq_toNat_cond, BitVec.toInt_eq_toNat_cond, e] at hh
        simp at hh
        apply BitVec.eq_of_toNat_eq; rw [e]; simp; omega
    rw [hs, e]
    have : ¬ (2 ^ 64 - x.toNat < 2 ^ 63) := by omega
    simp only [this, decide_false, Bool.false_eq_true, if_false]
    have eu : (umin t (0#64 - (0#64 - x))).toNat = min t.toNat x.toNat := by
      rw [umin_nat]; congr 1; simp
    rw [BitVec.toNat_sub, eu]; omega

end Harness
