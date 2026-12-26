/-
With the changes that PB-1 to PB-3 ask for, nothing has to be assumed about clocks, midnights, hiring and resuming
any more. What is left: prices, and an owner's zone whose offset stays the same.
-/
import BudgetProof
namespace Harness.Budget

/-- The changed code. Whether it also has the change for `total_limit` doesn't matter here. -/
def changedCode (total : Bool) : Code := { clock := true, hire := true, resume := true, total }

/-- A time that a clock can show: from 1970 on, and before the year 146 millions. -/
def real (t : W) : Bool := (0#64).sle t && t.slt 0x4000000000000000#64

/-- Everything happens in one zone, and an event is written down after the clock was read for it. The clock itself may jump. -/
def plain (o : BitVec 32) : Do → Bool
  | .ask now at_ r _ | .helpers now at_ r _ | .hire now at_ r _ _ _ => r.offset == o && real now && real at_ && now.sle at_
  | .drove at_ p | .helped at_ p => p == o && real at_
  | .reply at_ _ | .fail at_ _ | .cut at_ _ | .halt at_ | .resume at_ _ | .returned at_ _ _ | .dismiss at_ _ | .other at_ => real at_
  | .unheard | .save | .crash => true

theorem dayOf_int {t : W} (o : BitVec 32) (ht : real t) : (dayOf t o).toInt = (t.toInt + o.toInt * 60000).tdiv 86400000 := by
  simp only [real, Bool.and_eq_true, BitVec.sle_eq_decide, BitVec.slt_eq_decide, decide_eq_true_eq] at ht
  have z : (0#64).toInt = 0 := by decide
  have m : (0x4000000000000000#64).toInt = 4611686018427387904 := by decide
  rw [z, m] at ht
  have l := @BitVec.toInt_lt 32 o; have g := @BitVec.le_toInt 32 o
  have s : (o.signExtend 64).toInt = o.toInt := BitVec.toInt_signExtend_of_le (by decide)
  have k : (60000#64).toInt = 60000 := by decide
  have ah : (ahead o).toInt = o.toInt * 60000 := by
    unfold ahead; rw [BitVec.toInt_mul, s, k]; exact Int.bmod_eq_of_le (by omega) (by omega)
  have su : (t + ahead o).toInt = t.toInt + o.toInt * 60000 := by
    rw [BitVec.toInt_add, ah]; exact Int.bmod_eq_of_le (by omega) (by omega)
  have dv : day.toInt = 86400000 := by decide
  unfold dayOf
  rw [BitVec.toInt_sdiv_of_ne_or_ne _ _ (Or.inr (by decide)), su, dv]

theorem dayOf_mono {a b : W} (o : BitVec 32) (ha : real a) (hb : real b) (h : a.sle b) : (dayOf a o).sle (dayOf b o) := by
  simp only [BitVec.sle_eq_decide, decide_eq_true_eq] at h ⊢
  rw [dayOf_int o ha, dayOf_int o hb]
  exact Int.tdiv_le_tdiv (by omega) (by omega)

/-- A new state is at day 0. West of Greenwich that is still so when time begins, because the division cuts off. -/
theorem first_day {o : BitVec 32} (n : -1440 < o.toInt) : (0#64).sle (dayOf 0#64 o) := by
  have z : (0#64).toInt = 0 := by decide
  simp only [BitVec.sle_eq_decide, decide_eq_true_eq]
  rw [dayOf_int o (by decide), z]
  have k : (0 + o.toInt * 60000).tdiv 86400000 = 0 ∨ 0 ≤ o.toInt * 60000 := by
    by_cases p : 0 ≤ o.toInt * 60000
    · exact Or.inr p
    · left
      have : (-(0 + o.toInt * 60000)).tdiv 86400000 = 0 := Int.tdiv_eq_zero_of_lt (by omega) (by omega)
      rw [Int.neg_tdiv] at this; omega
  rcases k with k | k
  · rw [k]; exact Int.le_refl _
  · exact Int.tdiv_nonneg (by omega) (by omega)

structure Calm (o : BitVec 32) (s : S) : Prop where
  time : real s.time
  day : s.day.sle (dayOf s.time o)

theorem later_is_real {a b : W} (ha : real a) (hb : real b) : real (smax a b) := by unfold smax; split <;> assumption
theorem sle_refl (a : W) : a.sle a := by simp [BitVec.sle_eq_decide]
theorem sle_smax (a b : W) : a.sle (smax a b) ∧ b.sle (smax a b) := by
  unfold smax; simp only [BitVec.slt_eq_decide, BitVec.sle_eq_decide, decide_eq_true_eq]; split <;> constructor <;> omega

theorem Calm.same {o : BitVec 32} {s m : S} (h : Calm o s) (t : m.time = s.time) (d : m.day = s.day) : Calm o m :=
  ⟨t ▸ h.time, by rw [t, d]; exact h.day⟩

theorem Calm.on {o : BitVec 32} {s : S} (h : Calm o s) {at_ : W} (r : real at_) : Calm o (s.on at_) :=
  ⟨later_is_real r h.time, sle_trans h.day (dayOf_mono o h.time (later_is_real r h.time) (sle_smax at_ s.time).2)⟩

theorem Calm.begins {o : BitVec 32} {s : S} (h : Calm o s) (day : W) (k : day.sle (dayOf s.time o)) :
    Calm o (s.begins day) := ⟨h.time, k⟩

theorem Calm.turn {o : BitVec 32} {s : S} (h : Calm o s) : Calm o (s.turn o) := by
  unfold S.turn; split
  · exact h
  · exact h.begins _ (sle_refl _)

theorem Calm.asked {o : BitVec 32} {s : S} (h : Calm o s) (x : W) (c : Nat) : Calm o (s.ask x c) := h.same rfl rfl
theorem Calm.rested {o : BitVec 32} {s : S} (h : Calm o s) : Calm o s.rest := h.same rfl rfl
theorem Calm.added {o : BitVec 32} {s : S} (h : Calm o s) (x : W) : Calm o (s.add x) := h.same rfl rfl

theorem Calm.event {total : Bool} {o : BitVec 32} {s : S} (h : Calm o s) {at_ : W} (r : real at_) (e : Event)
    (z : ∀ x b k p, e = .asked x b k p → b = o) (z' : ∀ b k, e = .drove b k → b = o) (z'' : ∀ x b, e = .spent x b → b = o) :
    Calm o (apply (changedCode total) s at_ e) := by
  have t := h.on r
  cases e with
  | asked x b k p => cases z x b k p rfl; simp only [apply]; split; exact t; exact t.turn.asked _ _
  | drove b k => cases z' b k rfl; simp only [apply]; split; exact t; exact t.turn.rested
  | replied c => simp only [apply]; split; exact t.same rfl rfl; exact t
  | failed f => simp only [apply]; split; exact t.same rfl rfl; exact t
  | cut c => simp only [apply]; split; exact t.same rfl rfl; exact t
  | halted => simp only [apply, S.halt]; split; exact t.same rfl rfl; exact t
  | parted => simp only [apply, S.halt]; split; exact t.same rfl rfl; exact t.same rfl rfl
  | resumed f => simp only [apply]; split; exact t.same rfl rfl; exact t
  | spent x b => cases z'' x b rfl; exact t.turn.added _
  | hired n l c => exact t.same rfl rfl
  | returned n c => simp only [apply]; split; exact t; exact t.same rfl rfl
  | dismissed n => exact t.same rfl rfl
  | other => exact t

theorem Calm.recover {total : Bool} {o : BitVec 32} {s : S} (h : Calm o s) : Calm o (recover (changedCode total) s) := by
  unfold Budget.recover; split
  · exact (h.event h.time (.cut _) (by simp) (by simp) (by simp)).event h.time (.failed _) (by simp) (by simp) (by simp)
  · exact h

theorem Calm.clocks {total : Bool} {o : BitVec 32} {s : S} (h : Calm o s) {now at_ : W} (n : real now) (r : real at_) (l : now.sle at_) :
    clocks (changedCode total) s now at_ o := by
  have m := later_is_real r h.time
  simp only [Budget.clocks, changedCode, Bool.true_or, Bool.and_true, Bool.and_eq_true]
  exact ⟨(h.on r).day, dayOf_mono o n m (sle_trans l (sle_smax at_ s.time).1)⟩

/-- Every step of the changed program that is fair about prices is fair about everything. -/
theorem fair_enough {total : Bool} {o : BitVec 32} {M : Nat} {w : World} (h : Calm o w.mem) (d : Do) (p : plain o d)
    (f : fair (changedCode total) { clock := false, hire := false, resume := false } M w d) : fair (changedCode total) {} M w d := by
  cases d with
  | ask now at_ r cost =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨⟨⟨rfl, a⟩, b⟩, l⟩ := p
    simp only [fair, h.clocks a b l] at f ⊢; simpa using f
  | helpers now at_ r cost =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨⟨⟨rfl, a⟩, b⟩, l⟩ := p
    simp only [fair, h.clocks a b l] at f ⊢; simpa using f
  | hire now at_ r n limit cost =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨⟨⟨rfl, a⟩, b⟩, l⟩ := p
    have k : (changedCode total).hire = true := rfl
    simp only [fair, h.clocks a b l, k] at f ⊢; simpa using f
  | drove at_ q =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨rfl, a⟩ := p
    have t : turns w.mem at_ q := (h.on a).day
    simp only [fair, t]; rfl
  | helped at_ q =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨rfl, a⟩ := p
    have t : turns w.mem at_ q := (h.on a).day
    simp only [fair, t]; rfl
  | resume at_ fresh =>
    have k : (changedCode total).resume = true := rfl
    simp [fair, k]
  | reply at_ cost => exact f
  | fail at_ free => exact f
  | cut at_ cost => exact f
  | returned at_ n cost => exact f
  | halt at_ => rfl
  | unheard => rfl
  | dismiss at_ n => rfl
  | other at_ => rfl
  | save => rfl
  | crash => rfl

theorem Calm.step {total : Bool} {o : BitVec 32} {w w' : World} (h : Calm o w.mem) (k : Calm o w.disk) (d : Do) (p : plain o d)
    (s : step (changedCode total) w d = some w') : Calm o w'.mem ∧ Calm o w'.disk := by
  have none3 : ∀ e : Event, (∀ x b k p, e ≠ .asked x b k p) → (∀ b k, e ≠ .drove b k) → (∀ x b, e ≠ .spent x b) → ∀ at_, real at_ →
      Calm o (apply (changedCode total) w.mem at_ e) := fun e a b c at_ r =>
    h.event r e (fun x y z u q => absurd q (a x y z u)) (fun x y q => absurd q (b x y)) (fun x y q => absurd q (c x y))
  cases d with
  | ask now at_ r cost =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨⟨⟨rfl, a⟩, b⟩, l⟩ := p
    simp only [Budget.step] at s; split at s; rotate_left; · simp at s
    simp only [Option.some.injEq] at s; subst s
    have t := h.event (total := total) b (.asked r.reserve r.offset false cost) (by simp) (by simp) (by simp)
    exact ⟨t, t⟩
  | helpers now at_ r costs =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨⟨⟨rfl, a⟩, b⟩, l⟩ := p
    simp only [Budget.step] at s; split at s; rotate_left; · simp at s
    simp only [Option.some.injEq] at s; subst s
    have t := h.event (total := total) b (.spent (r.reserve * BitVec.ofNat 64 costs.length) r.offset) (by simp) (by simp) (by simp)
    exact ⟨t, t⟩
  | hire now at_ r n limit cost =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨⟨⟨rfl, a⟩, b⟩, l⟩ := p
    simp only [Budget.step] at s; split at s; rotate_left; · simp at s
    simp only [Option.some.injEq] at s; subst s
    have q : (changedCode total).hire = true := rfl
    simp only [q, if_true]
    have t := (h.event (total := total) b (.spent 0#64 r.offset) (by simp) (by simp) (by simp)).event (total := total) b
      (.hired n limit cost) (by simp) (by simp) (by simp)
    exact ⟨t, t⟩
  | drove at_ q =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨rfl, a⟩ := p
    simp only [Budget.step] at s; split at s; rotate_left; · simp at s
    simp only [Option.some.injEq] at s; subst s
    exact ⟨h.event (total := total) a (.drove q false) (by simp) (by simp) (by simp), k⟩
  | helped at_ q =>
    simp only [plain, Bool.and_eq_true, beq_iff_eq] at p; obtain ⟨rfl, a⟩ := p
    simp only [Budget.step] at s; split at s; · simp at s
    simp only [Option.some.injEq] at s; subst s
    exact ⟨h.event (total := total) a (.spent _ q) (by simp) (by simp) (by simp), k⟩
  | resume at_ fresh =>
    simp only [Budget.step] at s; split at s; rotate_left; · simp at s
    simp only [Option.some.injEq] at s; subst s
    exact ⟨none3 (.resumed fresh) (by simp) (by simp) (by simp) at_ p, k⟩
  | reply at_ cost => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨none3 (.replied cost) (by simp) (by simp) (by simp) at_ p, k⟩
  | fail at_ free => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨none3 (.failed free) (by simp) (by simp) (by simp) at_ p, k⟩
  | cut at_ cost => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨none3 (.cut cost) (by simp) (by simp) (by simp) at_ p, k⟩
  | halt at_ => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨none3 (.halted) (by simp) (by simp) (by simp) at_ p, k⟩
  | returned at_ n cost => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨none3 (.returned n cost) (by simp) (by simp) (by simp) at_ p, k⟩
  | dismiss at_ n => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨none3 (.dismissed n) (by simp) (by simp) (by simp) at_ p, k⟩
  | other at_ => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨none3 (.other) (by simp) (by simp) (by simp) at_ p, k⟩
  | unheard =>
    simp only [Budget.step] at s; split at s; · simp at s
    simp only [Option.some.injEq] at s; subst s; exact ⟨h, k⟩
  | save => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨h, h⟩
  | crash => simp only [Budget.step, Option.some.injEq] at s; subst s; exact ⟨k.recover, k⟩

theorem mended_run {total : Bool} {o : BitVec 32} {M : Nat} : ∀ (life : List Do) {w w' : World}, Calm o w.mem → Calm o w.disk → life.all (plain o) →
    run (changedCode total) { clock := false, hire := false, resume := false } M w life = some w' → run (changedCode total) {} M w life = some w'
  | [], _, _, _, _, _, h => h
  | d :: ds, w, w', a, b, p, h => by
    simp only [List.all_cons, Bool.and_eq_true] at p
    simp only [run] at h ⊢
    split at h
    · rename_i f
      rw [if_pos (fair_enough a d p.1 f)]
      cases e : step (changedCode total) w d with
      | none => simp [e] at h
      | some v =>
        simp only [e, Option.bind_some] at h ⊢
        obtain ⟨x, y⟩ := a.step b d p.1 e
        exact mended_run ds x y p.2 h
    · simp at h

/-- **With the changes, only prices and a steady zone are left to assume.** Clocks may jump, workers may be hired at any
time and be out when the owner gives a fresh allowance. -/
theorem kept_mended (total : Bool) (o : BitVec 32) (M : Nat) (hM : M < 2 ^ 64 - 1) (life : List Do) (w : World) (n : -1440 < o.toInt) (p : life.all (plain o))
    (h : run (changedCode total) { clock := false, hire := false, resume := false } M {} life = some w) :
    (∀ allowance, w.real allowance ≤ M) ∧ w.mem.spent.toNat + (if w.mem.asking then w.mem.reserved.toNat else 0) ≤ M := by
  have z : Calm o {} := ⟨by decide, first_day n⟩
  exact kept _ M hM life w (mended_run life z z p h)

end Harness.Budget
