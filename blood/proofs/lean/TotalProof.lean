/-
The limit for all of a life, `total_limit`. The day doesn't matter here, and nothing is ever given back to it
but what was set aside and not used.
-/
import BudgetProof
namespace Harness.Budget

def spare : List Worker → Nat
  | [] => 0
  | w :: ws => (w.limit.toNat - w.cost) + spare ws

def owing : List Held → Nat
  | [] => 0
  | h :: hs => (h.reserve.toNat - h.cost) + owing hs

def S.calling (s : S) : Nat := if s.asking then s.callCost else 0

structure Whole (T real : Nat) (s : S) : Prop where
  covers : real + spare s.workers ≤ s.total.toNat + s.calling
  within : s.total.toNat + s.reserving ≤ T
  call : s.asking → s.callCost ≤ s.reserved.toNat
  idle : s.asking = false → s.reserved = 0#64
  crew : ∀ w ∈ s.workers, w.cost ≤ w.limit.toNat ∧ w.limit.toNat < 2 ^ 63

structure Kept (T : Nat) (w : World) : Prop where
  mem : Whole T w.realTotal w.mem
  disk : Whole T w.realTotal w.disk
  helpers : w.realTotal + spare w.mem.workers + owing w.held ≤ w.mem.total.toNat + w.mem.calling
  held : ∀ h ∈ w.held, h.cost ≤ h.reserve.toNat ∧ h.reserve.toNat < 2 ^ 63
  quiet : w.held ≠ [] → w.mem.asking = false

theorem spare_append (w : Worker) : ∀ ws, spare (ws ++ [w]) = spare ws + (w.limit.toNat - w.cost)
  | [] => by simp [spare]
  | x :: ws => by simp [spare, spare_append w ws]; omega

theorem spare_erase (p : Worker → Bool) : ∀ {ws : List Worker} {w}, ws.find? p = some w →
    spare (ws.eraseP p) + (w.limit.toNat - w.cost) = spare ws
  | [], _, h => by simp at h
  | x :: ws, w, h => by
    by_cases k : p x
    · simp [List.find?, k] at h; subst h; simp [k, spare]; omega
    · simp [List.find?, k] at h; simp [k, spare]; have := spare_erase p h; omega

theorem spare_erase_le (p : Worker → Bool) : ∀ ws : List Worker, spare (ws.eraseP p) ≤ spare ws
  | [] => by simp
  | x :: ws => by
    by_cases k : p x
    · simp [k, spare]
    · simp [k, spare]; exact spare_erase_le p ws

theorem spare_map (d : W) : ∀ ws : List Worker, spare (ws.map fun w => { w with day := d }) = spare ws
  | [] => rfl
  | w :: ws => by simp [spare, spare_map d ws]

theorem owing_map (r : W) (e : Nat) : ∀ {costs : List Nat}, (∀ k ∈ costs, k ≤ r.toNat) →
    Budget.sum costs + owing (costs.map fun k => { reserve := r, cost := k, epoch := e }) = r.toNat * costs.length
  | [], _ => by simp [Budget.sum, owing]
  | k :: ks, h => by
    have := owing_map r e (costs := ks) fun x hx => h x (by simp [hx])
    have := h k (by simp)
    simp only [Budget.sum, owing, List.map, List.length_cons, Nat.mul_add]; omega

variable {T real : Nat} {s : S}

theorem Whole.begins (h : Whole T real s) (day : W) : Whole T real (s.begins day) :=
  ⟨h.covers, h.within, h.call, h.idle, h.crew⟩

theorem Whole.turn (h : Whole T real s) (o : BitVec 32) : Whole T real (s.turn o) := by
  unfold S.turn; split
  · exact h
  · exact h.begins _

theorem Whole.on (h : Whole T real s) (t : W) : Whole T real (s.on t) := ⟨h.covers, h.within, h.call, h.idle, h.crew⟩

theorem turn_total (o : BitVec 32) : (s.turn o).total = s.total := by unfold S.turn; split; rfl; exact begins_total _
theorem turn_workers (o : BitVec 32) : (s.turn o).workers = s.workers := by unfold S.turn; split; rfl; exact begins_workers _

theorem Whole.settle (h : Whole T real s) (hT : T < 2 ^ 64 - 1) (a : s.asking) {cost : W}
    (lo : s.callCost ≤ cost.toNat) (hi : cost.toNat ≤ s.reserved.toNat) : Whole T real (s.settle cost) := by
  have w := h.within; have c := h.covers
  simp only [S.reserving, S.calling, a, if_true] at w c
  have e : (satAdd s.total cost).toNat = s.total.toNat + cost.toNat := by rw [satAdd_nat]; omega
  refine ⟨?_, ?_, by simp [S.settle], by simp [S.settle], h.crew⟩
  · simp only [S.settle, S.calling, e]; simp; omega
  · simp only [S.settle, S.reserving, e]; simp; omega

theorem Whole.halt (h : Whole T real s) (hT : T < 2 ^ 64 - 1) : Whole T real s.halt := by
  unfold S.halt; split
  · rename_i a; exact h.settle hT a (h.call a) (Nat.le_refl _)
  · exact h

theorem Whole.cut (h : Whole T real s) (a : s.asking) {cost : W} (lo : s.callCost ≤ cost.toNat) :
    Whole T real { s with reserved := umin cost s.reserved } := by
  have w := h.within; have c := h.call a
  simp only [S.reserving, a, if_true] at w
  refine ⟨h.covers, ?_, ?_, fun n => by simp [a] at n, h.crew⟩
  · simp only [S.reserving, a, if_true, umin_nat]; omega
  · intro _; simp only [umin_nat]; omega

theorem Whole.recover (h : Whole T real s) (hT : T < 2 ^ 64 - 1) (c : Code) : Whole T real (recover c s) := by
  unfold Budget.recover; split
  · rename_i a
    have k := (h.on s.time).cut a (cost := s.reserved) (h.call a)
    simp only [apply, on_asking, a, if_true]
    exact (k.on _).settle hT a (k.call a) (Nat.le_refl _)
  · exact h

theorem Whole.fresh (h : Whole T real s) (c : Code) :
    Whole T real { s with spent := 0#64, epoch := s.epoch + 1,
                          workers := if c.resume then s.workers.map (fun w => { w with day := most }) else s.workers } := by
  have e : spare (if c.resume then s.workers.map (fun w => { w with day := most }) else s.workers) = spare s.workers := by
    split; exact spare_map _ _; rfl
  refine ⟨by simp only [e]; exact h.covers, h.within, h.call, h.idle, fun w hw => ?_⟩
  simp only at hw; split at hw
  · simp only [List.mem_map] at hw; obtain ⟨v, hv, rfl⟩ := hw; exact h.crew v hv
  · exact h.crew w hw

theorem Kept.with_mem {w : World} (i : Kept T w) {m : S} (h : Whole T w.realTotal m)
    (o : w.realTotal + spare m.workers + owing w.held ≤ m.total.toNat + m.calling)
    (q : w.held ≠ [] → m.asking = false) : Kept T { w with mem := m } := ⟨h, i.disk, o, i.held, q⟩

/-- When nobody is being asked, the state itself says enough. -/
theorem Kept.alone {w : World} (i : Kept T w) {m : S} (h : Whole T w.realTotal m) (nh : w.held = []) :
    Kept T { w with mem := m } := i.with_mem h (by have := h.covers; simpa [nh, owing]) (by simp [nh])

/-- When neither the total nor the call nor the workers have changed. -/
theorem Kept.same {w : World} (i : Kept T w) {m : S} (h : Whole T w.realTotal m) (t : m.total = w.mem.total)
    (a : m.asking = w.mem.asking) (k : m.callCost = w.mem.callCost) (l : spare m.workers ≤ spare w.mem.workers) :
    Kept T { w with mem := m } :=
  i.with_mem h (by have := i.helpers; simp only [S.calling, t, a, k] at *; omega) (by rw [a]; exact i.quiet)

theorem Kept.none {w : World} (i : Kept T w) (a : w.mem.asking) : w.held = [] := by
  by_cases h : w.held = []; exact h; have := i.quiet h; simp [this] at a

theorem Kept.begin {w : World} {m : S} {cost : Nat} {held : List Held}
    (covers : w.realTotal + cost + spare m.workers + owing held ≤ m.total.toNat + m.calling)
    (within : m.total.toNat + m.reserving ≤ T) (call : m.asking → m.callCost ≤ m.reserved.toNat)
    (idle : m.asking = false → m.reserved = 0#64)
    (crew : ∀ w ∈ m.workers, w.cost ≤ w.limit.toNat ∧ w.limit.toNat < 2 ^ 63)
    (each : ∀ h ∈ held, h.cost ≤ h.reserve.toNat ∧ h.reserve.toNat < 2 ^ 63)
    (q : held ≠ [] → m.asking = false) : Kept T (w.begin m cost held) := by
  have s : Whole T (w.realTotal + cost) m := ⟨by omega, within, call, idle, crew⟩
  exact ⟨s, s, covers, each, q⟩

theorem Kept.asks {w : World} {m : S} (t : Whole T w.realTotal m) (na : m.asking = false) {reserve : W} {cost : Nat}
    (price : cost ≤ reserve.toNat) (rm : m.total.toNat + reserve.toNat ≤ T) : Kept T (w.begin (m.ask reserve cost) cost) := by
  have cv := t.covers
  refine Kept.begin ?_ ?_ (fun _ => price) (by simp [S.ask]) t.crew (by simp) (by simp)
  · simp only [S.calling, S.ask, na, owing] at cv ⊢; simp at cv ⊢; omega
  · simpa [S.reserving, S.ask] using rm

theorem Kept.helping {w : World} {m : S} (t : Whole T w.realTotal m) (na : m.asking = false) {r x : W} {costs : List Nat}
    (price : ∀ k ∈ costs, k ≤ r.toNat) (e : x.toNat = r.toNat * costs.length) (small : r.toNat * costs.length < 2 ^ 63)
    (rm : m.total.toNat + x.toNat ≤ T) (hT : T < 2 ^ 64 - 1) :
    Kept T (w.begin (m.add x) (Budget.sum costs) (costs.map fun k => { reserve := r, cost := k, epoch := (m.add x).epoch })) := by
  have cv := t.covers
  have up := changed_up m.total x (by omega)
  have all := owing_map r (m.add x).epoch price
  refine Kept.begin ?_ ?_ (by simp [S.add, na]) (fun _ => t.idle na) t.crew ?_ (fun _ => na)
  · have tot : (m.add x).total.toNat = m.total.toNat + x.toNat := by show (changed m.total x).toNat = _; omega
    have cal : (m.add x).calling = 0 := by simp [S.calling, S.add, na]
    have cal' : m.calling = 0 := by simp [S.calling, na]
    have ws : (m.add x).workers = m.workers := rfl
    rw [tot, cal, ws]; omega
  · simp only [S.reserving, S.add, na, up, Bool.false_eq_true, if_false]; omega
  · intro h hh; simp only [List.mem_map] at hh; obtain ⟨k, hk, rfl⟩ := hh
    have : costs.length ≠ 0 := by intro z; simp at z; subst z; simp at hk
    have : r.toNat ≤ r.toNat * costs.length := Nat.le_mul_of_pos_right _ (by omega)
    exact ⟨price k hk, by simp only; omega⟩

theorem Kept.helped_by {w : World} (i : Kept T w) {m : S} {x : Held} {hs : List Held} (e : w.held = x :: hs) (t : Whole T w.realTotal m)
    (na : m.asking = false) (total : m.total = w.mem.total) (ws : m.workers = w.mem.workers) :
    Kept T { w with mem := m.add (0#64 - (x.reserve - BitVec.ofNat 64 x.cost)), held := hs } := by
  obtain ⟨a, b⟩ := i.held x (by simp [e])
  have q : w.mem.calling = 0 := by simp [S.calling, i.quiet (by simp [e])]
  have c := i.helpers; rw [e, ← total, ← ws, q] at c; simp only [owing] at c
  have sub : (x.reserve - BitVec.ofNat 64 x.cost).toNat = x.reserve.toNat - x.cost := by
    have m : x.cost % 2 ^ 64 = x.cost := Nat.mod_eq_of_lt (by omega)
    rw [BitVec.toNat_sub, BitVec.toNat_ofNat, m]; omega
  have gives := changed_down m.total (x.reserve - BitVec.ofNat 64 x.cost) (by omega)
  have ins := t.within
  have cov : w.realTotal + spare m.workers + owing hs ≤ (changed m.total (0#64 - (x.reserve - BitVec.ofNat 64 x.cost))).toNat := by
    rw [gives, sub]; omega
  refine ⟨⟨?_, ?_, ?_, fun _ => t.idle na, t.crew⟩, i.disk, ?_, fun h hh => i.held h (by simp [e, hh]), fun _ => na⟩
  · simp only [S.add, S.calling, na]; omega
  · simp only [S.add, S.reserving, na, gives] at *; omega
  · simp [S.add, na]
  · simp only [S.add, S.calling, na]; omega

theorem Kept.hired {w : World} {m : S} (h : Whole T w.realTotal m) {n : Nat} {limit : W} {cost : Nat}
    (small : limit.toNat < 2 ^ 63) (price : cost ≤ limit.toNat)
    (rm : m.total.toNat + m.reserved.toNat + limit.toNat ≤ T) (hT : T < 2 ^ 64 - 1) :
    Kept T (w.begin (m.hire n limit cost) cost) := by
  have e : (satAdd m.total limit).toNat = m.total.toNat + limit.toNat := by rw [satAdd_nat]; omega
  have c := h.covers
  refine Kept.begin ?_ ?_ h.call h.idle ?_ (by simp) (by simp)
  · simp only [S.hire, spare_append, e, owing, S.calling] at *; omega
  · simp only [S.hire, e, S.reserving] at *; split <;> omega
  · intro x hx
    simp only [S.hire, List.mem_append, List.mem_singleton] at hx
    rcases hx with hx | rfl
    · exact h.crew x hx
    · exact ⟨price, small⟩

theorem admits_total {c : Code} {r : Rules} {now x : W} (g : admits c s r now x) (k : r.total.toNat ≤ T) (hT : T < 2 ^ 64 - 1) :
    s.total.toNat + x.toNat ≤ T := by
  simp only [admits, Bool.and_eq_true, Bool.not_eq_true', decide_eq_false_iff_not, BitVec.lt_def, satAdd_nat] at g; omega

theorem Whole.returned (h : Whole T real s) (n : Nat) (cost : W) (w : Worker) (f : s.workers.find? (·.n == n) = some w)
    (lo : w.cost ≤ cost.toNat) (spent : W) :
    Whole T real { s with workers := s.workers.eraseP (·.n == n), spent, total := changed s.total (0#64 - (w.limit - umin cost w.limit)) }
    ∧ ∀ more, real + spare s.workers + more ≤ s.total.toNat + s.calling →
      real + spare (s.workers.eraseP (·.n == n)) + more ≤ (changed s.total (0#64 - (w.limit - umin cost w.limit))).toNat + s.calling := by
  obtain ⟨a, b⟩ := h.crew w (List.mem_of_find?_eq_some f)
  have sub : (w.limit - umin cost w.limit).toNat = w.limit.toNat - cost.toNat := by
    have := cost.isLt; have := w.limit.isLt
    rw [BitVec.toNat_sub, umin_nat]; omega
  have gives := changed_down s.total (w.limit - umin cost w.limit) (by omega)
  have sl := spare_erase (·.n == n) f
  have key : ∀ more, real + spare s.workers + more ≤ s.total.toNat + s.calling →
      real + spare (s.workers.eraseP (·.n == n)) + more ≤ (changed s.total (0#64 - (w.limit - umin cost w.limit))).toNat + s.calling := by
    intro more k; rw [gives, sub]; omega
  have i := h.within
  exact ⟨⟨by have := key 0 (by have := h.covers; omega); simpa using this, by simp only [gives, S.reserving] at *; omega,
    h.call, h.idle, fun x hx => h.crew x (List.mem_of_mem_eraseP hx)⟩, key⟩

theorem Whole.rest (t : Whole T real s) (na : s.asking = false) : Whole T real s.rest :=
  ⟨t.covers, by have := t.within; simp only [S.reserving, S.rest, na, Bool.false_eq_true, if_false] at *; exact this,
   by simp [S.rest, na], fun _ => rfl, t.crew⟩

theorem Kept.hired_after {w : World} {m : S} (t : Whole T w.realTotal m) (at_ : W) {n : Nat} {limit : W} {cost : Nat}
    (small : limit.toNat < 2 ^ 63) (price : cost ≤ limit.toNat)
    (rm : m.total.toNat + m.reserved.toNat + limit.toNat ≤ T) (hT : T < 2 ^ 64 - 1) :
    Kept T (w.begin (((m.add 0#64).on at_).hire n limit cost) cost) := by
  have same : (m.add 0#64).total = m.total := add_none m.total
  have u : Whole T w.realTotal (m.add 0#64) :=
    ⟨by rw [same]; exact t.covers, by rw [same]; exact t.within, t.call, t.idle, t.crew⟩
  refine Kept.hired (u.on at_) small price ?_ hT
  rw [on_total, same]; exact rm

theorem Kept.ask_step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code) {g : Given} (p : g.prices) {M : Nat} {now} {at_} {r} {cost} (f : fair c g M w (.ask now at_ r cost)) (ft : fairTotal c T (.ask now at_ r cost))
    (s : step c w (.ask now at_ r cost) = some w') : Kept T w' := by
  simp only [Budget.step] at s; split at s; rotate_left; · simp at s
  rename_i g'; simp only [Bool.and_eq_true, Bool.not_eq_true'] at g'
  obtain ⟨⟨na, _⟩, ad⟩ := g'
  simp only [fair, p, Bool.not_true, Bool.false_or, Bool.and_eq_true, decide_eq_true_eq] at f
  simp only [fairTotal, decide_eq_true_eq] at ft
  simp only [Option.some.injEq] at s; subst s
  have e : apply c w.mem at_ (.asked r.reserve r.offset false cost) = ((w.mem.on at_).turn r.offset).ask r.reserve cost := by
    simp [apply, na]
  rw [e]
  exact Kept.asks ((i.mem.on at_).turn _) (by rw [turn_asking]; exact na) f.1.2 (by rw [turn_total]; exact admits_total ad ft hT)

theorem Kept.drove_step {w w' : World} (i : Kept T w) (c : Code) {at_} {o}
    (s : step c w (.drove at_ o) = some w') : Kept T w' := by
  simp only [Budget.step] at s; split at s; rotate_left; · simp at s
  rename_i nh; simp only [Option.some.injEq] at s; subst s
  by_cases na : w.mem.asking
  · have e : apply c w.mem at_ (.drove o false) = w.mem.on at_ := by simp [apply, na]
    rw [e]; exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)
  · have na : w.mem.asking = false := by simpa using na
    rw [apply_drove c _ _ _ na]
    exact i.alone (((i.mem.on at_).turn o).rest (by rw [turn_asking]; exact na)) (empty_of nh)

theorem Kept.reply_step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code) {g : Given} (p : g.prices) {M : Nat} {at_} {cost} (f : fair c g M w (.reply at_ cost))
    (s : step c w (.reply at_ cost) = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]; split
  · rename_i a
    have a' : w.mem.asking = true := a
    simp only [fair, p, a'] at f; simp at f
    exact i.alone ((i.mem.on at_).settle hT a f.1 f.2) (i.none a)
  · exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)

theorem Kept.fail_step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code) {g : Given} (p : g.prices) {M : Nat} {at_} {free} (f : fair c g M w (.fail at_ free))
    (s : step c w (.fail at_ free) = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]; split
  · rename_i a
    refine i.alone ?_ (i.none a)
    cases free
    · exact (i.mem.on at_).settle hT a (i.mem.call a) (Nat.le_refl _)
    · have a' : w.mem.asking = true := a
      simp only [fair, p, a'] at f; simp at f
      exact (i.mem.on at_).settle hT a (cost := 0#64) (by simp [f]) (by simp)
  · exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)

theorem Kept.cut_step {w w' : World} (i : Kept T w) (c : Code) {g : Given} (p : g.prices) {M : Nat} {at_} {cost} (f : fair c g M w (.cut at_ cost))
    (s : step c w (.cut at_ cost) = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]; split
  · rename_i a
    have a' : w.mem.asking = true := a
    simp only [fair, p, a'] at f; simp at f
    exact i.alone ((i.mem.on at_).cut a f) (i.none a)
  · exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)

theorem Kept.halt_step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code) {at_}
    (s : step c w (.halt at_) = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]
  by_cases a : w.mem.asking
  · exact i.alone ((i.mem.on at_).halt hT) (i.none a)
  · have e : S.halt (w.mem.on at_) = w.mem.on at_ := by simp [S.halt, a]
    rw [e]; exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)

theorem Kept.resume_step {w w' : World} (i : Kept T w) (c : Code) {at_} {fresh}
    (s : step c w (.resume at_ fresh) = some w') : Kept T w' := by
  simp only [Budget.step] at s; split at s; rotate_left; · simp at s
  rename_i nh; simp only [Option.some.injEq] at s; subst s
  simp only [apply]; split
  · exact i.alone ((i.mem.on at_).fresh c) (empty_of nh)
  · exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)

theorem Kept.helpers_step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code) {g : Given} (p : g.prices) {M : Nat} {now} {at_} {r} {costs} (f : fair c g M w (.helpers now at_ r costs)) (ft : fairTotal c T (.helpers now at_ r costs))
    (s : step c w (.helpers now at_ r costs) = some w') : Kept T w' := by
  simp only [Budget.step] at s; split at s; rotate_left; · simp at s
  rename_i g'; simp only [Bool.and_eq_true, Bool.not_eq_true', decide_eq_true_eq] at g'
  obtain ⟨⟨⟨na, _⟩, small⟩, ad⟩ := g'
  simp only [fair, p, Bool.not_true, Bool.false_or, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true] at f
  simp only [fairTotal, decide_eq_true_eq] at ft
  simp only [Option.some.injEq] at s; subst s
  rw [apply_spent]
  exact Kept.helping ((i.mem.on at_).turn _) (by rw [turn_asking]; exact na) f.1.2 (times r.reserve costs.length small) small
    (by rw [turn_total]; exact admits_total ad ft hT) hT

theorem Kept.helped_step {w w' : World} (i : Kept T w) (c : Code) {at_} {o}
    (s : step c w (.helped at_ o) = some w') : Kept T w' := by
  simp only [Budget.step] at s; split at s; · simp at s
  rename_i x hs e; simp only [Option.some.injEq] at s; subst s
  rw [apply_spent]
  exact i.helped_by e ((i.mem.on at_).turn o) (by rw [turn_asking]; exact i.quiet (by simp [e])) (turn_total o) (turn_workers o)

theorem Kept.unheard_step {w w' : World} (i : Kept T w) (c : Code)
    (s : step c w .unheard = some w') : Kept T w' := by
  simp only [Budget.step] at s; split at s; · simp at s
  rename_i x hs e; simp only [Option.some.injEq] at s; subst s
  have c := i.helpers; rw [e] at c; simp only [owing] at c
  exact ⟨i.mem, i.disk, by simp only; omega, fun h hh => i.held h (by simp [e, hh]), fun _ => i.quiet (by simp [e])⟩

theorem Kept.hire_step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code) {g : Given} (p : g.prices) {M : Nat} {now} {at_} {r} {n} {limit} {cost} (f : fair c g M w (.hire now at_ r n limit cost)) (ft : fairTotal c T (.hire now at_ r n limit cost))
    (s : step c w (.hire now at_ r n limit cost) = some w') : Kept T w' := by
  simp only [Budget.step] at s; split at s; rotate_left; · simp at s
  rename_i g'; simp only [fairTotal, Bool.and_eq_true, decide_eq_true_eq] at ft
  simp only [Bool.and_eq_true, affords, ft.1, Bool.not_true, Bool.false_or, Bool.not_eq_true', decide_eq_false_iff_not, decide_eq_true_eq] at g'
  obtain ⟨_, ⟨fits, _⟩, ad⟩ := g'
  simp only [fair, p, Bool.not_true, Bool.false_or, Bool.and_eq_true, decide_eq_true_eq] at f
  have rm : w.mem.total.toNat + w.mem.reserved.toNat + limit.toNat ≤ T := by
    have x : (limit + r.reserve).toNat = limit.toNat + r.reserve.toNat := by rw [BitVec.toNat_add]; omega
    simp only [BitVec.lt_def, satAdd_nat, x] at ad; omega
  simp only [Option.some.injEq] at s; subst s
  split
  · rw [apply_hired, apply_spent]
    exact Kept.hired_after ((i.mem.on at_).turn r.offset) at_ f.1.1.2 f.1.2 (by rw [turn_total, turn_reserved]; exact rm) hT
  · exact Kept.hired (i.mem.on at_) f.1.1.2 f.1.2 rm hT

theorem Kept.returned_step {w w' : World} (i : Kept T w) (c : Code) {g : Given} (p : g.prices) {M : Nat} {at_} {n} {cost} (f : fair c g M w (.returned at_ n cost))
    (s : step c w (.returned at_ n cost) = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  simp only [apply]; split
  · exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)
  · rename_i x e
    simp only [fair, p, Bool.not_true, Bool.false_or, List.all_eq_true, Bool.or_eq_true, bne_iff_ne, decide_eq_true_eq] at f
    have lo := (f x (List.mem_of_find?_eq_some e)).resolve_left (by have := List.find?_some e; simpa using this)
    have r := fun spent => (i.mem.on at_).returned n cost x e lo spent
    exact i.with_mem (r _).1 ((r 0#64).2 _ i.helpers) i.quiet

theorem Kept.dismiss_step {w w' : World} (i : Kept T w) (c : Code) {at_} {n}
    (s : step c w (.dismiss at_ n) = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  have le := spare_erase_le (·.n == n) w.mem.workers
  have h := i.mem
  exact i.same (m := { w.mem.on at_ with workers := w.mem.workers.eraseP (·.n == n) })
    ⟨by have := h.covers; show _ + spare (w.mem.workers.eraseP (·.n == n)) ≤ w.mem.total.toNat + w.mem.calling; omega,
     h.within, h.call, h.idle, fun x hx => h.crew x (List.mem_of_mem_eraseP hx)⟩ rfl rfl rfl le

theorem Kept.other_step {w w' : World} (i : Kept T w) (c : Code) {at_}
    (s : step c w (.other at_) = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  exact i.same (i.mem.on at_) rfl rfl rfl (Nat.le_refl _)

theorem Kept.save_step {w w' : World} (i : Kept T w) (c : Code)
    (s : step c w .save = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  exact ⟨i.mem, i.mem, i.helpers, i.held, i.quiet⟩

theorem Kept.crash_step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code)
    (s : step c w .crash = some w') : Kept T w' := by
  simp only [Budget.step, Option.some.injEq] at s; subst s
  have r := i.disk.recover hT c
  exact ⟨r, i.disk, by have := r.covers; simpa [owing], by simp, by simp⟩

theorem Kept.step {w w' : World} (i : Kept T w) (hT : T < 2 ^ 64 - 1) (c : Code) (g : Given) (p : g.prices) (M : Nat) (d : Do)
    (f : fair c g M w d) (ft : fairTotal c T d) (s : step c w d = some w') : Kept T w' := by
  cases d with
  | ask now at_ r cost => exact i.ask_step hT c p f ft s
  | drove at_ o => exact i.drove_step c s
  | reply at_ cost => exact i.reply_step hT c p f s
  | fail at_ free => exact i.fail_step hT c p f s
  | cut at_ cost => exact i.cut_step c p f s
  | halt at_ => exact i.halt_step hT c s
  | resume at_ fresh => exact i.resume_step c s
  | helpers now at_ r costs => exact i.helpers_step hT c p f ft s
  | helped at_ o => exact i.helped_step c s
  | unheard => exact i.unheard_step c s
  | hire now at_ r n limit cost => exact i.hire_step hT c p f ft s
  | returned at_ n cost => exact i.returned_step c p f s
  | dismiss at_ n => exact i.dismiss_step c s
  | other at_ => exact i.other_step c s
  | save => exact i.save_step c s
  | crash => exact i.crash_step hT c s

theorem Kept.whole (hT : T < 2 ^ 64 - 1) (c : Code) (g : Given) (p : g.prices) (M : Nat) : ∀ (ds : List Do) {w w' : World},
    Kept T w → ds.all (fairTotal c T) → run c g M w ds = some w' → Kept T w'
  | [], w, w', i, _, h => by simp [Budget.run] at h; exact h ▸ i
  | d :: ds, w, w', i, k, h => by
    simp only [List.all_cons, Bool.and_eq_true] at k
    simp only [Budget.run] at h
    split at h
    · rename_i f
      cases e : Budget.step c w d with
      | none => simp [e] at h
      | some v => simp [e] at h; exact Kept.whole hT c g p M ds (i.step hT c g p M d f k.1 e) k.2 h
    · simp at h

/-- **A life never costs more than `total_limit`**, whatever the clock does and whoever is resumed when. As the code is,
that is for a life in which nobody is hired. With `Code.total` it is for all. -/
theorem kept_total (c : Code) (g : Given) (p : g.prices) (M T : Nat) (hT : T < 2 ^ 64 - 1) (life : List Do) (w : World)
    (k : life.all (fairTotal c T)) (h : run c g M {} life = some w) :
    w.realTotal ≤ T ∧ w.mem.total.toNat + (if w.mem.asking then w.mem.reserved.toNat else 0) ≤ T := by
  have z : Whole T 0 {} := ⟨by simp [spare], by simp [S.reserving], by simp, by simp, by simp⟩
  have i := Kept.whole hT c g p M life (w := {}) ⟨z, z, by simp [spare, owing], by simp, by simp⟩ k h
  refine ⟨?_, i.mem.within⟩
  have a := i.mem.covers; have b := i.mem.within
  have : w.mem.calling ≤ w.mem.reserving := by
    unfold S.calling S.reserving; split
    · rename_i a; exact i.mem.call a
    · omega
  omega

end Harness.Budget
