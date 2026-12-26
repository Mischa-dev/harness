/-
No allowance pays for more than its limit, in lives of any length.
-/
import Sums
import Budget
namespace Harness.Budget

/-- What workers hired on allowance `e` may still give back. -/
def slack (e : Nat) : List Worker → Nat
  | [] => 0
  | w :: ws => (if w.epoch = e then w.limit.toNat - w.cost else 0) + slack e ws

/-- The same for helpers. -/
def owed (e : Nat) : List Held → Nat
  | [] => 0
  | h :: hs => (if h.epoch = e then h.reserve.toNat - h.cost else 0) + owed e hs

/-- What the running call will have cost, if this allowance pays for it. -/
def S.running (s : S) : Nat := if s.asking ∧ s.callEpoch = s.epoch then s.callCost else 0
def S.reserving (s : S) : Nat := if s.asking then s.reserved.toNat else 0

/-- What holds of the state in memory and of the one on disk. -/
structure Sound (M : Nat) (real : Nat → Nat) (s : S) : Prop where
  covers : real s.epoch + slack s.epoch s.workers ≤ s.spent.toNat + s.running
  within : s.spent.toNat + s.reserving ≤ M
  call : s.asking → s.callCost ≤ s.reserved.toNat
  callEpoch : s.callEpoch ≤ s.epoch
  crew : ∀ w ∈ s.workers, w.cost ≤ w.limit.toNat ∧ w.limit.toNat < 2 ^ 63 ∧ w.epoch ≤ s.epoch
    ∧ w.day.sle s.day ∧ (w.day = s.day → w.epoch = s.epoch)
  later : ∀ e, s.epoch < e → real e = 0
  day : (0#64).sle s.day

structure Inv (M : Nat) (w : World) : Prop where
  mem : Sound M w.real w.mem
  disk : Sound M w.real w.disk
  helpers : w.real w.mem.epoch + slack w.mem.epoch w.mem.workers + owed w.mem.epoch w.held ≤ w.mem.spent.toNat + w.mem.running
  held : ∀ h ∈ w.held, h.cost ≤ h.reserve.toNat ∧ h.reserve.toNat < 2 ^ 63 ∧ h.epoch ≤ w.mem.epoch
    ∧ (h.epoch = w.mem.epoch ∨ w.mem.spent = 0#64)
  quiet : w.held ≠ [] → w.mem.asking = false
  all : ∀ e, w.real e ≤ M

/-! ### Small facts -/

theorem sle_trans {a b c : W} (h : a.sle b) (k : b.sle c) : a.sle c := by
  simp only [BitVec.sle_eq_decide, decide_eq_true_eq] at *; omega

theorem sle_antisymm {a b : W} (h : a.sle b) (k : b.sle a) : a = b := by
  simp only [BitVec.sle_eq_decide, decide_eq_true_eq] at *
  exact BitVec.eq_of_toInt_eq (by omega)

theorem slack_new {e : Nat} : ∀ {ws : List Worker}, (∀ w ∈ ws, w.epoch < e) → slack e ws = 0
  | [], _ => rfl
  | w :: ws, h => by
    have := h w (by simp)
    have k : w.epoch ≠ e := by omega
    simp [slack, k, slack_new (ws := ws) fun x hx => h x (by simp [hx])]

theorem owed_new {e : Nat} : ∀ {hs : List Held}, (∀ h ∈ hs, h.epoch ≠ e) → owed e hs = 0
  | [], _ => rfl
  | h :: hs, k => by simp [owed, k h (by simp), owed_new (hs := hs) fun x hx => k x (by simp [hx])]

theorem slack_append (e : Nat) (w : Worker) : ∀ ws, slack e (ws ++ [w]) = slack e ws + (if w.epoch = e then w.limit.toNat - w.cost else 0)
  | [] => by simp [slack]
  | x :: ws => by simp [slack, slack_append e w ws]; omega

theorem slack_erase (e : Nat) (p : Worker → Bool) : ∀ {ws : List Worker} {w}, ws.find? p = some w →
    slack e (ws.eraseP p) + (if w.epoch = e then w.limit.toNat - w.cost else 0) = slack e ws
  | [], _, h => by simp at h
  | x :: ws, w, h => by
    by_cases k : p x
    · simp [List.find?, k] at h; subst h; simp [k, slack]; omega
    · simp [List.find?, k] at h; simp [k, slack]; have := slack_erase e p h; omega

theorem slack_erase_le (e : Nat) (p : Worker → Bool) : ∀ ws : List Worker, slack e (ws.eraseP p) ≤ slack e ws
  | [] => by simp
  | x :: ws => by
    by_cases k : p x
    · simp [k, slack]
    · simp [k, slack]; exact slack_erase_le e p ws

theorem slack_map (e : Nat) (d : W) : ∀ ws : List Worker, slack e (ws.map fun w => { w with day := d }) = slack e ws
  | [] => rfl
  | w :: ws => by simp [slack, slack_map e d ws]

variable {M : Nat} {real : Nat → Nat} {s : S}

/-! ### One event at a time -/

@[simp] theorem on_day (t : W) : (s.on t).day = s.day := rfl
@[simp] theorem on_spent (t : W) : (s.on t).spent = s.spent := rfl
@[simp] theorem on_total (t : W) : (s.on t).total = s.total := rfl
@[simp] theorem on_reserved (t : W) : (s.on t).reserved = s.reserved := rfl
@[simp] theorem on_asking (t : W) : (s.on t).asking = s.asking := rfl
@[simp] theorem on_workers (t : W) : (s.on t).workers = s.workers := rfl
@[simp] theorem on_epoch (t : W) : (s.on t).epoch = s.epoch := rfl
@[simp] theorem on_callCost (t : W) : (s.on t).callCost = s.callCost := rfl
@[simp] theorem on_callEpoch (t : W) : (s.on t).callEpoch = s.callEpoch := rfl

@[simp] theorem begins_day (d : W) : (s.begins d).day = d := rfl
@[simp] theorem begins_spent (d : W) : (s.begins d).spent = 0#64 := rfl
@[simp] theorem begins_total (d : W) : (s.begins d).total = s.total := rfl
@[simp] theorem begins_reserved (d : W) : (s.begins d).reserved = s.reserved := rfl
@[simp] theorem begins_asking (d : W) : (s.begins d).asking = s.asking := rfl
@[simp] theorem begins_workers (d : W) : (s.begins d).workers = s.workers := rfl
@[simp] theorem begins_epoch (d : W) : (s.begins d).epoch = s.epoch + 1 := rfl

theorem turn_asking (o : BitVec 32) : (s.turn o).asking = s.asking := by unfold S.turn; split; rfl; exact begins_asking _
theorem turn_reserved (o : BitVec 32) : (s.turn o).reserved = s.reserved := by unfold S.turn; split; rfl; exact begins_reserved _

theorem Sound.on (h : Sound M real s) (t : W) : Sound M real (s.on t) :=
  ⟨h.covers, h.within, h.call, h.callEpoch, h.crew, h.later, h.day⟩

theorem Sound.begins (h : Sound M real s) (d : W) (k : s.day.sle d) (ne : d ≠ s.day) : Sound M real (s.begins d) := by
  have fresh : ∀ w ∈ s.workers, w.epoch < s.epoch + 1 := fun w hw => by have := (h.crew w hw).2.2.1; omega
  refine ⟨?_, ?_, h.call, Nat.le_succ_of_le h.callEpoch, ?_, ?_, sle_trans h.day k⟩
  · simp [h.later (s.epoch + 1) (by omega), slack_new fresh]
  · have := h.within; simp [S.reserving] at *; omega
  · intro w hw
    obtain ⟨a, b, c, e, _⟩ := h.crew w hw
    exact ⟨a, b, Nat.le_succ_of_le c, sle_trans e k, fun x => absurd (sle_antisymm (show d.sle s.day by rw [← show w.day = d from x]; exact e) k) ne⟩
  · intro e he; exact h.later e (by simp at he; omega)

theorem Sound.turn (h : Sound M real s) (o : BitVec 32) (k : s.day.sle (dayOf s.time o)) : Sound M real (s.turn o) := by
  unfold S.turn; split
  · exact h
  · rename_i ne; exact h.begins _ k ne

/-- A call is over, and `cost` is said to be what it took. -/
theorem Sound.settle (h : Sound M real s) (hM : M < 2 ^ 64 - 1) (a : s.asking) {cost : W}
    (lo : s.callCost ≤ cost.toNat) (hi : cost.toNat ≤ s.reserved.toNat) : Sound M real (s.settle cost) := by
  have w := h.within; have c := h.covers
  simp only [S.reserving, S.running, a, if_true, true_and] at w c
  have e : (satAdd s.spent cost).toNat = s.spent.toNat + cost.toNat := by rw [satAdd_nat]; omega
  refine ⟨?_, ?_, by simp [S.settle], h.callEpoch, h.crew, h.later, h.day⟩
  · simp only [S.settle, S.running, e]; split at c <;> simp <;> omega
  · simp only [S.settle, S.reserving, e]; simp; omega

theorem Sound.halt (h : Sound M real s) (hM : M < 2 ^ 64 - 1) : Sound M real s.halt := by
  unfold S.halt; split
  · rename_i a; exact h.settle hM a (h.call a) (Nat.le_refl _)
  · exact h

theorem Sound.fewer (h : Sound M real s) {ws : List Worker} (sub : ∀ w ∈ ws, w ∈ s.workers)
    (le : slack s.epoch ws ≤ slack s.epoch s.workers) : Sound M real { s with workers := ws } :=
  ⟨by have := h.covers; simp [S.running] at *; omega, h.within, h.call, h.callEpoch, fun w hw => h.crew w (sub w hw), h.later, h.day⟩

theorem Sound.cut (h : Sound M real s) (a : s.asking) {cost : W} (lo : s.callCost ≤ cost.toNat) :
    Sound M real { s with reserved := umin cost s.reserved } := by
  have w := h.within; have c := h.call a
  simp only [S.reserving, a, if_true] at w
  refine ⟨h.covers, ?_, ?_, h.callEpoch, h.crew, h.later, h.day⟩
  · simp only [S.reserving, a, if_true, umin_nat]; omega
  · intro _; simp only [umin_nat]; omega

theorem Sound.recover (h : Sound M real s) (hM : M < 2 ^ 64 - 1) (c : Code) : Sound M real (recover c s) := by
  unfold Budget.recover; split
  · rename_i a
    have k := (h.on s.time).cut a (cost := s.reserved) (h.call a)
    simp only [apply, on_asking, a, if_true]
    exact (k.on _).settle hM a (k.call a) (Nat.le_refl _)
  · exact h

theorem Sound.fresh (h : Sound M real s) (c : Code) (k : c.resume = false → ∀ w ∈ s.workers, w.day ≠ s.day) :
    Sound M real { s with spent := 0#64, epoch := s.epoch + 1,
                          workers := if c.resume then s.workers.map (fun w => { w with day := most }) else s.workers } := by
  have old : ∀ w ∈ s.workers, w.epoch < s.epoch + 1 := fun w hw => by have := (h.crew w hw).2.2.1; omega
  have z : slack (s.epoch + 1) (if c.resume then s.workers.map (fun w => { w with day := most }) else s.workers) = 0 := by
    split
    · rw [slack_map]; exact slack_new old
    · exact slack_new old
  refine ⟨?_, ?_, h.call, by have := h.callEpoch; simp; omega, ?_, fun e he => h.later e (by simp at he; omega), h.day⟩
  · simp [h.later (s.epoch + 1) (by omega), z]
  · have := h.within; simp [S.reserving] at *; omega
  · have never : ∀ d : W, (0#64).sle d → most.sle d ∧ most ≠ d := by
      intro d hd
      simp only [BitVec.sle_eq_decide, decide_eq_true_eq] at *
      have m : most.toInt = -1 := by decide
      have z : (0#64).toInt = 0 := by decide
      rw [z] at hd
      exact ⟨by omega, fun e => by rw [← e] at hd; omega⟩
    intro w hw
    cases r : c.resume
    · simp [r] at hw
      obtain ⟨a, b, c', d, _⟩ := h.crew w hw
      exact ⟨a, b, by simp; omega, d, fun e => absurd e (k r w hw)⟩
    · simp [r] at hw
      obtain ⟨v, hv, rfl⟩ := hw
      obtain ⟨a, b, c', _, _⟩ := h.crew v hv
      exact ⟨a, b, by simp; omega, (never _ h.day).1, fun e => absurd e (never _ h.day).2⟩

/-- A worker is done. What it leaves of its limit goes back to the allowance that it came from, or nowhere. -/
theorem Sound.returned (h : Sound M real s) (n : Nat) (cost : W) (w : Worker) (f : s.workers.find? (·.n == n) = some w)
    (lo : w.cost ≤ cost.toNat) (total : W) :
    Sound M real { s with workers := s.workers.eraseP (·.n == n), total,
                          spent := if w.day = s.day then changed s.spent (0#64 - (w.limit - umin cost w.limit)) else s.spent } := by
  obtain ⟨a, b, _, _, same⟩ := h.crew w (List.mem_of_find?_eq_some f)
  have sub : (w.limit - umin cost w.limit).toNat = w.limit.toNat - cost.toNat := by
    have := cost.isLt; have := w.limit.isLt
    rw [BitVec.toNat_sub, umin_nat]; omega
  have gives := changed_down s.spent (w.limit - umin cost w.limit) (by omega)
  have sl := slack_erase s.epoch (·.n == n) f
  have c := h.covers; have i := h.within
  refine ⟨?_, ?_, h.call, h.callEpoch, fun x hx => h.crew x (List.mem_of_mem_eraseP hx), h.later, h.day⟩
  · by_cases d : w.day = s.day
    · simp only [d, if_true, gives, sub]
      simp only [same d, if_true] at sl
      simp only [S.running] at *; omega
    · simp only [d, if_false]; simp only [S.running] at *; omega
  · by_cases d : w.day = s.day
    · simp only [d, if_true, gives]; simp only [S.reserving] at *; omega
    · simp only [d, if_false]; exact i

/-! ### Helpers -/

structure Owing (real : Nat → Nat) (s : S) (held : List Held) : Prop where
  covers : real s.epoch + slack s.epoch s.workers + owed s.epoch held ≤ s.spent.toNat + s.running
  each : ∀ h ∈ held, h.cost ≤ h.reserve.toNat ∧ h.reserve.toNat < 2 ^ 63 ∧ h.epoch ≤ s.epoch ∧ (h.epoch = s.epoch ∨ s.spent = 0#64)

theorem Owing.on {held : List Held} (k : Owing real s held) (t : W) : Owing real (s.on t) held := ⟨k.covers, k.each⟩

theorem Sound.none (h : Sound M real s) : Owing real s [] := ⟨by have := h.covers; simpa [owed], by simp⟩

theorem Owing.begins {held : List Held} (k : Owing real s held) (h : Sound M real s) (d : W) : Owing real (s.begins d) held := by
  have old : ∀ w ∈ s.workers, w.epoch < s.epoch + 1 := fun w hw => by have := (h.crew w hw).2.2.1; omega
  have gone : ∀ x ∈ held, x.epoch ≠ s.epoch + 1 := fun x hx => by have := (k.each x hx).2.2.1; omega
  refine ⟨by simp [h.later (s.epoch + 1) (by omega), slack_new old, owed_new gone], fun x hx => ?_⟩
  obtain ⟨a, b, c, _⟩ := k.each x hx
  exact ⟨a, b, Nat.le_succ_of_le c, Or.inr rfl⟩

theorem Owing.turn {held : List Held} (k : Owing real s held) (h : Sound M real s) (o : BitVec 32) : Owing real (s.turn o) held := by
  unfold S.turn; split
  · exact k
  · exact k.begins h _

/-- A helper has answered, and gives back what it didn't need. -/
theorem Owing.pay {x : Held} {held : List Held} (k : Owing real s (x :: held)) (h : Sound M real s) (total : W) :
    let t := { s with total, spent := changed s.spent (0#64 - (x.reserve - BitVec.ofNat 64 x.cost)) }
    Sound M real t ∧ Owing real t held := by
  obtain ⟨a, b, _, e⟩ := k.each x (by simp)
  have sub : (x.reserve - BitVec.ofNat 64 x.cost).toNat = x.reserve.toNat - x.cost := by
    have m : x.cost % 2 ^ 64 = x.cost := Nat.mod_eq_of_lt (by omega)
    rw [BitVec.toNat_sub, BitVec.toNat_ofNat, m]; omega
  have gives := changed_down s.spent (x.reserve - BitVec.ofNat 64 x.cost) (by omega)
  have c := k.covers; have i := h.within
  simp only [owed] at c
  have cov : real s.epoch + slack s.epoch s.workers + owed s.epoch held ≤ s.spent.toNat - (x.reserve.toNat - x.cost) + s.running := by
    by_cases same : x.epoch = s.epoch
    · simp only [same, if_true] at c; omega
    · have z : s.spent = 0#64 := e.resolve_left same
      simp only [same, if_false, z] at c ⊢; simp at c ⊢; omega
  refine ⟨⟨?_, ?_, h.call, h.callEpoch, h.crew, h.later, h.day⟩, ⟨?_, ?_⟩⟩
  · simp only [gives, sub, S.running] at *; omega
  · simp only [gives, S.reserving] at *; omega
  · simp only [gives, sub, S.running] at *; omega
  · intro y hy
    obtain ⟨a', b', c', e'⟩ := k.each y (by simp [hy])
    refine ⟨a', b', c', e'.imp id fun z => BitVec.eq_of_toNat_eq ?_⟩
    rw [z] at gives; simp only [z]; rw [gives]; simp

theorem Owing.returned {held : List Held} (k : Owing real s held) (h : Sound M real s) (n : Nat) (cost : W) (w : Worker)
    (f : s.workers.find? (·.n == n) = some w) (lo : w.cost ≤ cost.toNat) (total time : W) :
    Owing real { s with time, workers := s.workers.eraseP (·.n == n), total,
                        spent := if w.day = s.day then changed s.spent (0#64 - (w.limit - umin cost w.limit)) else s.spent } held := by
  obtain ⟨a, b, _, _, same⟩ := h.crew w (List.mem_of_find?_eq_some f)
  have sub : (w.limit - umin cost w.limit).toNat = w.limit.toNat - cost.toNat := by
    have := cost.isLt; have := w.limit.isLt
    rw [BitVec.toNat_sub, umin_nat]; omega
  have gives := changed_down s.spent (w.limit - umin cost w.limit) (by omega)
  have sl := slack_erase s.epoch (·.n == n) f
  have c := k.covers
  refine ⟨?_, fun x hx => ?_⟩
  · by_cases d : w.day = s.day
    · simp only [d, if_true, gives, sub]
      simp only [same d, if_true] at sl
      simp only [S.running] at *; omega
    · simp only [d, if_false]; simp only [S.running] at *; omega
  · obtain ⟨a', b', c', e'⟩ := k.each x hx
    refine ⟨a', b', c', e'.imp id fun z => ?_⟩
    simp only; split
    · apply BitVec.eq_of_toNat_eq; rw [gives, z]; simp
    · exact z

/-! ### Something begins -/

theorem bump_same (f : Nat → Nat) (e x : Nat) : bump f e x e = f e + x := by simp [bump]
theorem bump_other (f : Nat → Nat) {e i : Nat} (x : Nat) (h : i ≠ e) : bump f e x i = f i := by simp [bump, h]

/-- Room for `x` was found in what is left of a day. Then there is room for it on the day it is written down on. -/
theorem room (c : Code) (r : Rules) (now at_ x : W) (hM : M < 2 ^ 64 - 1) (daily : r.daily.toNat ≤ M)
    (k : clocks c s now at_ r.offset) (g : ¬ r.daily < satAdd (today c s r now) x) :
    ((s.on at_).turn r.offset).spent.toNat + x.toNat ≤ M := by
  have g' : (today c s r now).toNat + x.toNat ≤ M := by
    simp only [BitVec.lt_def, satAdd_nat, Nat.not_lt] at g; omega
  simp only [clocks, Bool.and_eq_true, Bool.or_eq_true] at k
  obtain ⟨⟨k1, k2⟩, k3⟩ := k
  unfold S.turn
  split
  · rename_i same
    have same : dayOf (smax at_ s.time) r.offset = s.day := same
    rw [on_spent]
    rw [same] at k2
    have yes : today c s r now = s.spent := by
      unfold today
      cases cc : c.clock
      · simp [cc] at k3; simp [sle_antisymm k3 k2]
      · simp [k2]
    rw [yes] at g'; exact g'
  · rw [begins_spent]; simp; omega

theorem Inv.turned {w : World} (i : Inv M w) (at_ : W) (o : BitVec 32) (k : turns w.mem at_ o) :
    Sound M w.real ((w.mem.on at_).turn o) := (i.mem.on at_).turn o k

theorem Inv.step_mem {w : World} (i : Inv M w) {m : S} (h : Sound M w.real m) (o : Owing w.real m w.held)
    (q : w.held ≠ [] → m.asking = false) : Inv M { w with mem := m } :=
  ⟨h, i.disk, o.covers, o.each, q, i.all⟩

theorem Inv.owing {w : World} (i : Inv M w) : Owing w.real w.mem w.held := ⟨i.helpers, i.held⟩

/-- Something new is paid for by the state `m`, which is saved before it goes out. -/
theorem Inv.begin {w : World} (i : Inv M w) {m : S} {cost : Nat} {held : List Held}
    (later : ∀ e, m.epoch < e → w.real e = 0)
    (covers : w.real m.epoch + cost + slack m.epoch m.workers + owed m.epoch held ≤ m.spent.toNat + m.running)
    (within : m.spent.toNat + m.reserving ≤ M) (call : m.asking → m.callCost ≤ m.reserved.toNat)
    (callEpoch : m.callEpoch ≤ m.epoch)
    (crew : ∀ w ∈ m.workers, w.cost ≤ w.limit.toNat ∧ w.limit.toNat < 2 ^ 63 ∧ w.epoch ≤ m.epoch
      ∧ w.day.sle m.day ∧ (w.day = m.day → w.epoch = m.epoch))
    (day : (0#64).sle m.day)
    (each : ∀ h ∈ held, h.cost ≤ h.reserve.toNat ∧ h.reserve.toNat < 2 ^ 63 ∧ h.epoch = m.epoch)
    (q : held ≠ [] → m.asking = false) : Inv M (w.begin m cost held) := by
  have run : m.running ≤ m.reserving := by
    unfold S.running S.reserving; split
    · rename_i a; simp [a.1, call a.1]
    · omega
  have s : Sound M (bump w.real m.epoch cost) m :=
    ⟨by rw [bump_same]; omega, within, call, callEpoch, crew,
     fun e he => by rw [bump_other _ _ (by omega)]; exact later e he, day⟩
  refine ⟨s, s, ?_, fun h hh => ?_, q, fun e => ?_⟩
  · simp only [World.begin, bump_same]; omega
  · obtain ⟨a, b, c⟩ := each h hh; exact ⟨a, b, by simp [World.begin, c], Or.inl c⟩
  · by_cases k : e = m.epoch
    · subst k; simp only [World.begin, bump_same]; omega
    · simp only [World.begin]; rw [bump_other _ _ k]; exact i.all e

/-- A worker is hired, by the state `m` that the memory is in by then. -/
theorem Inv.hired {w : World} (i : Inv M w) {m : S} (h : Sound M w.real m) {n : Nat} {limit : W} {cost : Nat}
    (small : limit.toNat < 2 ^ 63) (price : cost ≤ limit.toNat)
    (rm : m.spent.toNat + m.reserving + limit.toNat ≤ M ∨ limit = 0#64) (hM : M < 2 ^ 64 - 1) :
    Inv M (w.begin (m.hire n limit cost) cost) := by
  have wi := h.within
  have rm : m.spent.toNat + m.reserving + limit.toNat ≤ M := by
    rcases rm with r | r; exact r; subst r; simpa using wi
  have e : (satAdd m.spent limit).toNat = m.spent.toNat + limit.toNat := by rw [satAdd_nat]; omega
  have c := h.covers
  refine i.begin h.later ?_ ?_ h.call h.callEpoch ?_ h.day (by simp) (by simp)
  · simp only [S.hire, slack_append, e, owed, S.running] at *; simp; omega
  · simp only [S.hire, e, S.reserving] at *; omega
  · intro x hx
    simp only [S.hire] at hx
    simp only [List.mem_append, List.mem_singleton] at hx
    rcases hx with hx | rfl
    · exact h.crew x hx
    · exact ⟨price, small, Nat.le_refl _, by simp [S.hire, BitVec.sle_eq_decide], fun _ => rfl⟩

theorem owed_map (r : W) (e : Nat) : ∀ {costs : List Nat}, (∀ k ∈ costs, k ≤ r.toNat) →
    sum costs + owed e (costs.map fun k => { reserve := r, cost := k, epoch := e }) = r.toNat * costs.length
  | [], _ => by simp [sum, owed]
  | k :: ks, h => by
    have := owed_map r e (costs := ks) fun x hx => h x (by simp [hx])
    have := h k (by simp)
    simp only [sum, owed, List.map, List.length_cons, if_true, Nat.mul_add]; omega

/-! The next ones are about any state `m`, and not only about one that has just turned to a day. The kernel
runs out of stack when it has to look into a day. -/

theorem Sound.idle {m : S} (t : Sound M real m) (na : m.asking = false) : Sound M real m.rest :=
  ⟨t.covers, by have := t.within; simp only [S.reserving, S.rest, na, Bool.false_eq_true, if_false] at *; exact this,
   by simp [S.rest, na], t.callEpoch, t.crew, t.later, t.day⟩

theorem add_none (t : W) : changed t 0#64 = t := by
  apply BitVec.eq_of_toNat_eq
  have := changed_up t 0#64 (by simp)
  have := t.isLt
  simp at *; omega

theorem Sound.add_none (h : Sound M real s) : Sound M real (s.add 0#64) :=
  ⟨by simp only [S.add, Budget.add_none]; exact h.covers, by simp only [S.add, Budget.add_none]; exact h.within,
   h.call, h.callEpoch, h.crew, h.later, h.day⟩

theorem add_none_spent : (s.add 0#64).spent = s.spent := add_none _

theorem Inv.asks {w : World} (i : Inv M w) {m : S} (t : Sound M w.real m) (na : m.asking = false) {reserve : W} {cost : Nat}
    (price : cost ≤ reserve.toNat) (rm : m.spent.toNat + reserve.toNat ≤ M) :
    Inv M (w.begin (m.ask reserve cost) cost) := by
  have cv := t.covers
  refine i.begin t.later ?_ ?_ (fun _ => price) (Nat.le_refl _) t.crew t.day (by simp) (by simp)
  · simp only [S.running, S.ask, na, owed] at cv ⊢; simp at cv ⊢; omega
  · simpa [S.reserving, S.ask] using rm

theorem Inv.helping {w : World} (i : Inv M w) {m : S} (t : Sound M w.real m) (na : m.asking = false) {r x : W} {costs : List Nat}
    (price : ∀ k ∈ costs, k ≤ r.toNat) (e : x.toNat = r.toNat * costs.length) (small : r.toNat * costs.length < 2 ^ 63)
    (rm : m.spent.toNat + x.toNat ≤ M) (hM : M < 2 ^ 64 - 1) :
    Inv M (w.begin (m.add x) (Budget.sum costs)
      (costs.map fun k => { reserve := r, cost := k, epoch := (m.add x).epoch })) := by
  have cv := t.covers
  have up := changed_up m.spent x (by omega)
  have all := owed_map r m.epoch price
  show Inv M (w.begin (m.add x) _ (costs.map fun k => { reserve := r, cost := k, epoch := m.epoch }))
  refine i.begin t.later ?_ ?_ (by simp [S.add, na]) t.callEpoch t.crew t.day ?_ (fun _ => na)
  · simp only [S.running, S.add, na, up, Bool.false_eq_true, false_and, if_false] at cv ⊢; omega
  · simp only [S.reserving, S.add, na, up, Bool.false_eq_true, if_false]; omega
  · intro h hh; simp only [List.mem_map] at hh; obtain ⟨k, hk, rfl⟩ := hh
    have : costs.length ≠ 0 := by intro z; simp at z; subst z; simp at hk
    have : r.toNat ≤ r.toNat * costs.length := Nat.le_mul_of_pos_right _ (by omega)
    exact ⟨price k hk, by simp only; omega, rfl⟩

theorem Inv.helped_by {w : World} (i : Inv M w) {m : S} {x : Held} {hs : List Held} (t : Sound M w.real m)
    (o : Owing w.real m (x :: hs)) (na : m.asking = false) :
    Inv M { w with mem := m.add (0#64 - (x.reserve - BitVec.ofNat 64 x.cost)), held := hs } :=
  have p := o.pay t (changed m.total (0#64 - (x.reserve - BitVec.ofNat 64 x.cost)))
  ⟨p.1, i.disk, p.2.covers, p.2.each, fun _ => na, i.all⟩

theorem times (r : W) (n : Nat) (small : r.toNat * n < 2 ^ 63) : (r * BitVec.ofNat 64 n).toNat = r.toNat * n := by
  by_cases z : r.toNat = 0
  · simp [BitVec.toNat_mul, z]
  · have : n ≤ r.toNat * n := Nat.le_mul_of_pos_left _ (by omega)
    rw [BitVec.toNat_mul, BitVec.toNat_ofNat, Nat.mod_eq_of_lt (a := n) (by omega), Nat.mod_eq_of_lt (by omega)]

/-- There is room for the limit beside what was spent today and what is set aside. -/
theorem room_to_hire (c : Code) (r : Rules) (now limit : W) (fits : limit.toNat + r.reserve.toNat < 2 ^ 64)
    (g : ¬ left c s r now < limit + r.reserve) :
    (today c s r now).toNat + (s.reserved.toNat + limit.toNat) ≤ r.daily.toNat ∨ limit = 0#64 := by
  have l := umin_nat (satAdd (today c s r now) s.reserved) r.daily
  rw [satAdd_nat] at l
  simp only [BitVec.lt_def, left, BitVec.toNat_sub, BitVec.toNat_add, l, Nat.not_lt] at g
  have := r.daily.isLt; have := r.reserve.isLt
  by_cases z : limit.toNat = 0
  · exact Or.inr (BitVec.eq_of_toNat_eq (by simpa using z))
  · left; omega

theorem two {a b d t : W} (h : t.toNat + (a.toNat + b.toNat) ≤ d.toNat) :
    (a + b).toNat = a.toNat + b.toNat ∧ ¬ d < satAdd t (a + b) := by
  have := d.isLt
  have x : (a + b).toNat = a.toNat + b.toNat := by rw [BitVec.toNat_add]; omega
  exact ⟨x, by simp only [BitVec.lt_def, satAdd_nat, x]; omega⟩

theorem room_later (c : Code) (r : Rules) (now at_ : W) {limit : W} (hM : M < 2 ^ 64 - 1) (daily : r.daily.toNat ≤ M)
    (k : clocks c s now at_ r.offset)
    (g : (today c s r now).toNat + (s.reserved.toNat + limit.toNat) ≤ r.daily.toNat ∨ limit = 0#64) :
    ((s.on at_).turn r.offset).spent.toNat + (((s.on at_).turn r.offset).reserved.toNat + limit.toNat) ≤ M ∨ limit = 0#64 := by
  refine g.imp (fun h => ?_) id
  obtain ⟨x, fits⟩ := two h
  have rm := room c r now at_ _ hM daily k fits
  rw [turn_reserved, on_reserved, ← x]; exact rm

theorem today_same (c : Code) (r : Rules) (now : W) (k : s.day = dayOf now r.offset) : today c s r now = s.spent := by
  unfold today; rw [← k]; simp [BitVec.sle_eq_decide]

theorem Inv.hired_now {w : World} (i : Inv M w) (at_ : W) {n : Nat} {limit daily : W} {cost : Nat}
    (small : limit.toNat < 2 ^ 63) (price : cost ≤ limit.toNat) (most : daily.toNat ≤ M)
    (g : w.mem.spent.toNat + (w.mem.reserved.toNat + limit.toNat) ≤ daily.toNat ∨ limit = 0#64) (hM : M < 2 ^ 64 - 1) :
    Inv M (w.begin ((w.mem.on at_).hire n limit cost) cost) :=
  i.hired (i.mem.on at_) small price
    (g.imp (fun h => by simp only [S.reserving, on_spent, on_reserved]; split <;> omega) id) hM

theorem Inv.hired_later {w : World} (i : Inv M w) {m : S} (t : Sound M w.real m) (at_ : W) {n : Nat} {limit : W} {cost : Nat}
    (small : limit.toNat < 2 ^ 63) (price : cost ≤ limit.toNat)
    (rm : m.spent.toNat + (m.reserved.toNat + limit.toNat) ≤ M ∨ limit = 0#64) (hM : M < 2 ^ 64 - 1) :
    Inv M (w.begin (((m.add 0#64).on at_).hire n limit cost) cost) :=
  i.hired (t.add_none.on at_) small price
    (rm.imp (fun h => by
      have e : ((m.add 0#64).on at_).reserving = m.reserving := rfl
      rw [on_spent, add_none_spent, e, S.reserving]; split <;> omega) id) hM

theorem empty_of {α} {l : List α} (h : l.isEmpty) : l = [] := by simpa using h

theorem apply_drove (c : Code) (s : S) (at_ : W) (o : BitVec 32) (na : s.asking = false) :
    apply c s at_ (.drove o false) = ((s.on at_).turn o).rest := by simp [apply, na]

theorem apply_spent (c : Code) (s : S) (at_ by_ : W) (o : BitVec 32) :
    apply c s at_ (.spent by_ o) = ((s.on at_).turn o).add by_ := rfl

theorem apply_hired (c : Code) (s : S) (at_ limit : W) (n cost : Nat) :
    apply c s at_ (.hired n limit cost) = (s.on at_).hire n limit cost := rfl

theorem Inv.ask {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code) {now} {at_} {r} {cost}
    (f : fair c {} M w (.ask now at_ r cost)) (s : step c w (.ask now at_ r cost) = some w') : Inv M w' := by
  simp only [Budget.step] at s
  split at s; rotate_left; · simp at s
  rename_i g; simp only [Bool.and_eq_true, admits, Bool.not_eq_true', decide_eq_false_iff_not] at g
  obtain ⟨⟨na, nh⟩, _, g⟩ := g
  simp only [fair, Bool.and_eq_true, Bool.not_true, Bool.false_or, decide_eq_true_eq] at f
  obtain ⟨⟨daily, price⟩, k⟩ := f
  have rm := room c r now at_ r.reserve hM daily k g
  have t := i.turned at_ r.offset (by simp [clocks] at k; exact k.1.1)
  simp only [Option.some.injEq] at s; subst s
  have e : apply c w.mem at_ (.asked r.reserve r.offset false cost) = ((w.mem.on at_).turn r.offset).ask r.reserve cost := by
    simp [apply, na]
  have na' : ((w.mem.on at_).turn r.offset).asking = false := by rw [turn_asking]; exact na
  rw [e]; exact i.asks t na' price rm

theorem Inv.drove {w w' : World} (i : Inv M w) (c : Code) {at_} {o}
    (f : fair c {} M w (.drove at_ o)) (s : step c w (.drove at_ o) = some w') : Inv M w' := by
  simp only [Budget.step] at s
  split at s; rotate_left; · simp at s
  rename_i nh; simp only [Option.some.injEq] at s; subst s
  have nh := empty_of nh
  simp only [fair, Bool.not_true, Bool.false_or] at f
  have t := i.turned at_ o f
  by_cases na : w.mem.asking
  · have e : apply c w.mem at_ (.drove o false) = w.mem.on at_ := by simp [apply, na]
    rw [e]; exact i.step_mem (i.mem.on at_) (nh ▸ (i.mem.on at_).none) (by simp [nh])
  · have na : w.mem.asking = false := by simpa using na
    have na' : ((w.mem.on at_).turn o).asking = false := by rw [turn_asking]; exact na
    rw [apply_drove c _ _ _ na]
    exact i.step_mem (t.idle na') (nh ▸ (t.idle na').none) (by simp [nh])

theorem Inv.reply {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code) {at_} {cost}
    (f : fair c {} M w (.reply at_ cost)) (s : step c w (.reply at_ cost) = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]
  split
  · rename_i a
    have nh : w.held = [] := by
      by_cases h : w.held = []; exact h; have := i.quiet h; simp [this] at a
    have a' : w.mem.asking = true := a
    simp only [fair, a'] at f; simp at f
    have t := (i.mem.on at_).settle hM a f.1 f.2
    exact i.step_mem t (nh ▸ t.none) (by simp [nh])
  · exact i.step_mem (i.mem.on at_) (i.owing.on at_) i.quiet

theorem Inv.fail {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code) {at_} {free}
    (f : fair c {} M w (.fail at_ free)) (s : step c w (.fail at_ free) = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]
  split
  · rename_i a
    have nh : w.held = [] := by
      by_cases h : w.held = []; exact h; have := i.quiet h; simp [this] at a
    have t : Sound M w.real (S.settle (w.mem.on at_) (if free then 0#64 else (w.mem.on at_).reserved)) := by
      cases free
      · exact (i.mem.on at_).settle hM a (i.mem.call a) (Nat.le_refl _)
      · have a' : w.mem.asking = true := a
        simp only [fair, a'] at f; simp at f
        exact (i.mem.on at_).settle hM a (cost := 0#64) (by simp [f]) (by simp)
    exact i.step_mem t (nh ▸ t.none) (by simp [nh])
  · exact i.step_mem (i.mem.on at_) (i.owing.on at_) i.quiet

theorem Inv.cut {w w' : World} (i : Inv M w) (c : Code) {at_} {cost}
    (f : fair c {} M w (.cut at_ cost)) (s : step c w (.cut at_ cost) = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]
  split
  · rename_i a
    have nh : w.held = [] := by
      by_cases h : w.held = []; exact h; have := i.quiet h; simp [this] at a
    have a' : w.mem.asking = true := a
    simp only [fair, a'] at f; simp at f
    have t := (i.mem.on at_).cut a f
    exact i.step_mem t (nh ▸ t.none) (by simp [nh])
  · exact i.step_mem (i.mem.on at_) (i.owing.on at_) i.quiet

theorem Inv.halt {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code) {at_}
    (s : step c w (.halt at_) = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]
  have t := (i.mem.on at_).halt hM
  by_cases a : w.mem.asking
  · have nh : w.held = [] := by
      by_cases h : w.held = []; exact h; have := i.quiet h; simp [this] at a
    exact i.step_mem t (nh ▸ t.none) (by simp [nh])
  · have e : S.halt (w.mem.on at_) = (w.mem.on at_) := by
      simp [S.halt, a]
    rw [e] at t ⊢
    exact i.step_mem t (i.owing.on at_) i.quiet

theorem Inv.resume {w w' : World} (i : Inv M w) (c : Code) {at_} {fresh}
    (f : fair c {} M w (.resume at_ fresh)) (s : step c w (.resume at_ fresh) = some w') : Inv M w' := by
  simp only [Budget.step] at s
  split at s; rotate_left; · simp at s
  rename_i nh; simp only [Option.some.injEq] at s; subst s
  have nh := empty_of nh
  simp only [apply]
  split
  · rename_i fr
    simp only [fair, fr, Bool.not_true, Bool.false_or, Bool.or_eq_true, List.all_eq_true, bne_iff_ne] at f
    have t := (i.mem.on at_).fresh c fun r x hx => (f.resolve_left (by simp [r])) x hx
    exact i.step_mem t (nh ▸ t.none) (by simp [nh])
  · exact i.step_mem (i.mem.on at_) (nh ▸ (i.mem.on at_).none) (by simp [nh])

theorem Inv.ask_helpers {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code) {now} {at_} {r} {costs}
    (f : fair c {} M w (.helpers now at_ r costs)) (s : step c w (.helpers now at_ r costs) = some w') : Inv M w' := by
  simp only [Budget.step] at s
  split at s; rotate_left; · simp at s
  rename_i g; simp only [Bool.and_eq_true, admits, Bool.not_eq_true', decide_eq_false_iff_not, decide_eq_true_eq] at g
  obtain ⟨⟨⟨na, nh⟩, small⟩, _, g⟩ := g
  simp only [fair, Bool.and_eq_true, Bool.not_true, Bool.false_or, decide_eq_true_eq, List.all_eq_true] at f
  obtain ⟨⟨daily, price⟩, k⟩ := f
  have rm := room c r now at_ _ hM daily k g
  have t := i.turned at_ r.offset (by simp [clocks] at k; exact k.1.1)
  simp only [Option.some.injEq] at s; subst s
  have na' : ((w.mem.on at_).turn r.offset).asking = false := by rw [turn_asking]; exact na
  rw [apply_spent]
  exact i.helping t na' price (times r.reserve costs.length small) small rm hM

theorem Inv.helped {w w' : World} (i : Inv M w) (c : Code) {at_} {o}
    (f : fair c {} M w (.helped at_ o)) (s : step c w (.helped at_ o) = some w') : Inv M w' := by
  simp only [Budget.step] at s
  split at s; · simp at s
  rename_i x hs e; simp only [Option.some.injEq] at s; subst s
  simp only [fair, Bool.not_true, Bool.false_or] at f
  have t := i.turned at_ o f
  have ow : Owing w.real w.mem (x :: hs) := e ▸ i.owing
  have ow' := ow.on at_
  have ow' := ow'.turn (i.mem.on at_) o
  have na' : ((w.mem.on at_).turn o).asking = false := by
    rw [turn_asking]; exact i.quiet (by simp [e])
  rw [apply_spent]
  exact i.helped_by t ow' na'

theorem Inv.unheard {w w' : World} (i : Inv M w) (c : Code)
    (s : step c w .unheard = some w') : Inv M w' := by
  simp only [Budget.step] at s
  split at s; · simp at s
  rename_i x hs e; simp only [Option.some.injEq] at s; subst s
  have c := i.helpers; rw [e] at c; simp only [owed] at c
  exact ⟨i.mem, i.disk, by simp only; omega, fun h hh => i.held h (by simp [e, hh]), fun _ => i.quiet (by simp [e]), i.all⟩

theorem Inv.hire {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code) {now} {at_} {r} {n} {limit} {cost}
    (f : fair c {} M w (.hire now at_ r n limit cost)) (s : step c w (.hire now at_ r n limit cost) = some w') : Inv M w' := by
  simp only [Budget.step] at s
  split at s; rotate_left; · simp at s
  rename_i g; simp only [Bool.and_eq_true, affords, Bool.not_eq_true', decide_eq_false_iff_not, decide_eq_true_eq] at g
  obtain ⟨nh, ⟨fits, g⟩, _⟩ := g
  simp only [fair, Bool.and_eq_true, Bool.not_true, Bool.false_or, decide_eq_true_eq] at f
  obtain ⟨⟨⟨daily, small⟩, price⟩, k⟩ := f
  simp only [Option.some.injEq] at s; subst s
  have g' := room_to_hire c r now limit fits g
  cases ch : c.hire
  · simp only [ch, Bool.false_eq_true, if_false, beq_iff_eq] at k
    rw [today_same c r now k] at g'
    exact i.hired_now at_ small price daily g' hM
  · simp only [ch, if_true] at k
    have t := i.turned at_ r.offset (by simp [clocks] at k; exact k.1.1)
    have rm := room_later c r now at_ hM daily k g'
    simp only [if_true]; rw [apply_hired, apply_spent]
    exact i.hired_later t at_ small price rm hM

theorem Inv.returned {w w' : World} (i : Inv M w) (c : Code) {at_} {n} {cost}
    (f : fair c {} M w (.returned at_ n cost)) (s : step c w (.returned at_ n cost) = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]
  split
  · exact i.step_mem (i.mem.on at_) (i.owing.on at_) i.quiet
  · rename_i x e
    simp only [fair, Bool.not_true, Bool.false_or, List.all_eq_true, Bool.or_eq_true, bne_iff_ne, decide_eq_true_eq] at f
    have lo := (f x (List.mem_of_find?_eq_some e)).resolve_left (by have := List.find?_some e; simpa using this)
    have r := (i.mem.on at_).returned n cost x e lo (changed w.mem.total (0#64 - (x.limit - umin cost x.limit)))
    exact i.step_mem r (i.owing.returned i.mem n cost x e lo _ _) i.quiet

theorem Inv.dismiss {w w' : World} (i : Inv M w) (c : Code) {at_} {n}
    (s : step c w (.dismiss at_ n) = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]
  have le := slack_erase_le w.mem.epoch (·.n == n) w.mem.workers
  have o := i.owing.covers
  exact i.step_mem ((i.mem.on at_).fewer (fun x hx => List.mem_of_mem_eraseP hx) le)
    ⟨by show w.real w.mem.epoch + slack w.mem.epoch (w.mem.workers.eraseP (·.n == n)) + owed w.mem.epoch w.held ≤ w.mem.spent.toNat + w.mem.running; omega, i.owing.each⟩ i.quiet

theorem Inv.other {w w' : World} (i : Inv M w) (c : Code) {at_}
    (s : step c w (.other at_) = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  exact i.step_mem (i.mem.on at_) (i.owing.on at_) i.quiet

theorem Inv.save {w w' : World} (i : Inv M w) (c : Code)
    (s : step c w .save = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  exact ⟨i.mem, i.mem, i.helpers, i.held, i.quiet, i.all⟩

theorem Inv.crash {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code)
    (s : step c w .crash = some w') : Inv M w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  have r := i.disk.recover hM c
  exact ⟨r, i.disk, r.none.covers, by simp, by simp, i.all⟩

/-- Whatever the program does, if it is fair, the sums stay right. -/
theorem Inv.step {w w' : World} (i : Inv M w) (hM : M < 2 ^ 64 - 1) (c : Code) (d : Do)
    (f : fair c {} M w d) (s : step c w d = some w') : Inv M w' := by
  cases d with
  | ask now at_ r cost => exact i.ask hM c f s
  | drove at_ o => exact i.drove c f s
  | reply at_ cost => exact i.reply hM c f s
  | fail at_ free => exact i.fail hM c f s
  | cut at_ cost => exact i.cut c f s
  | halt at_ => exact i.halt hM c s
  | resume at_ fresh => exact i.resume c f s
  | helpers now at_ r costs => exact i.ask_helpers hM c f s
  | helped at_ o => exact i.helped c f s
  | unheard => exact i.unheard c s
  | hire now at_ r n limit cost => exact i.hire hM c f s
  | returned at_ n cost => exact i.returned c f s
  | dismiss at_ n => exact i.dismiss c s
  | other at_ => exact i.other c s
  | save => exact i.save c s
  | crash => exact i.crash hM c s

theorem Inv.first (M : Nat) : Inv M {} := by
  have s : Sound M (fun _ => 0) {} := ⟨by simp [slack], by simp [S.reserving], by simp, by simp, by simp, by simp, by decide⟩
  exact ⟨s, s, by simp [slack, owed], by simp, by simp, by simp⟩

theorem Inv.whole (hM : M < 2 ^ 64 - 1) (c : Code) : ∀ (ds : List Do) {w w' : World}, Inv M w → run c {} M w ds = some w' → Inv M w'
  | [], w, w', i, h => by simp [Budget.run] at h; exact h ▸ i
  | d :: ds, w, w', i, h => by
    simp only [Budget.run] at h
    split at h
    · rename_i f
      cases e : Budget.step c w d with
      | none => simp [e] at h
      | some v => simp [e] at h; exact Inv.whole hM c ds (i.step hM c d f e) h
    · simp at h

/-- **No allowance pays for more than the limit.** In every life, of any length, with crashes anywhere, on every day
and after every fresh allowance: what was really spent on it, what runs included, is at most the highest limit there
was. And the program's own sum, with what it has set aside for a running call, is too. -/
theorem kept (c : Code) (M : Nat) (hM : M < 2 ^ 64 - 1) (life : List Do) (w : World) (h : run c {} M {} life = some w) :
    (∀ allowance, w.real allowance ≤ M) ∧
    w.mem.spent.toNat + (if w.mem.asking then w.mem.reserved.toNat else 0) ≤ M := by
  have i := Inv.whole hM c life (Inv.first M) h
  exact ⟨i.all, i.mem.within⟩

end Harness.Budget
