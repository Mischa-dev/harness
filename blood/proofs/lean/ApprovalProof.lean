/-
What needs a yes runs only on a yes to exactly that, in time, and each yes is used once. In lives of any length.
-/
import Approval
namespace Harness.Approval

def Phase.isAllowed : Phase → Bool | .allowed _ => true | _ => false
def Phase.isHeld : Phase → Bool | .held _ => true | _ => false

/-- A yes that hasn't been used. -/
def Call.token (c : Call) (n : Nat) : Bool := c.n == n && c.phase.isAllowed

/-- This run used up a yes. As the code is, one that only looks doesn't. -/
def Run.used (c : Code) (r : Run) (n : Nat) : Bool := r.n == n && r.needs && (c.looks || !r.looks)

/-- This one must not happen again. -/
def Run.once (c : Code) (r : Run) : Bool := !r.say && (!r.looks || c.looks && r.needs)

/-- What holds of a state, in memory or on disk, beside what was asked, answered and done so far. -/
structure Good (c : Code) (asked yes : List Asked) (runs : List Run) (s : S) : Prop where
  num : ∀ k ∈ s.calls ++ s.aside, k.n ≤ s.numbered
  one : ∀ n, s.calls.countP (·.is n) + s.aside.countP (·.is n) ≤ 1
  plain : ∀ k ∈ s.calls, !k.phase.isAllowed && !k.phase.isHeld
  held : ∀ k ∈ s.aside, ∀ u, k.phase = .held u → ⟨k.n, k.what, u⟩ ∈ asked
  allowed : ∀ k ∈ s.aside, ∀ u, k.phase = .allowed u → ⟨k.n, k.what, u⟩ ∈ yes
  paid : ∀ n, runs.countP (·.used c n) + s.aside.countP (·.token n) ≤ yes.countP (·.n == n)
  over : ∀ r ∈ runs, r.once c → r.n ≤ s.numbered ∧
    ∀ k ∈ s.calls ++ s.aside, k.is r.n → k.say = false ∧ (k.phase = .started ∨ k.phase = .unread)

structure Inv (c : Code) (w : World) : Prop where
  mem : Good c w.asked w.yes w.runs w.mem
  disk : Good c w.asked w.yes w.runs w.disk
  backed : ∀ r ∈ w.runs, r.needs → ∃ y ∈ w.yes, y.n = r.n ∧ y.what = r.what ∧ r.now < y.until_
  shown : ∀ y ∈ w.yes, y ∈ w.asked
  single : ∀ n, w.runs.countP (fun r => r.n == n && r.once c) ≤ 1

/-! ### Lists -/

theorem only {α} {p : α → Bool} : ∀ {l : List α} {a b : α}, l.countP p ≤ 1 → a ∈ l → b ∈ l → p a → p b → a = b
  | [], _, _, _, h, _, _, _ => by simp at h
  | x :: l, a, b, le, ha, hb, pa, pb => by
    simp only [List.countP_cons] at le
    have pos : ∀ {z}, z ∈ l → p z → 0 < l.countP p := fun hz pz => List.countP_pos_iff.2 ⟨_, hz, pz⟩
    rcases List.mem_cons.1 ha with rfl | ha' <;> rcases List.mem_cons.1 hb with rfl | hb'
    · rfl
    · have := pos hb' pb; simp only [pa, if_true] at le; omega
    · have := pos ha' pa; simp only [pb, if_true] at le; omega
    · exact only (by omega) ha' hb' pa pb

theorem count_map {α} {p q : α → Bool} {f : α → α} (h : ∀ a, p (f a) → q a) (l : List α) : (l.map f).countP p ≤ l.countP q := by
  rw [List.countP_map]; exact List.countP_mono_left fun a _ => h a

theorem count_zero {α} {p : α → Bool} {l : List α} (h : ∀ a ∈ l, ¬ p a) : l.countP p = 0 := List.countP_eq_zero.2 h

theorem count_erase {p q : Call → Bool} : ∀ {l : List Call} {c}, l.find? p = some c → q c → (l.eraseP p).countP q + 1 = l.countP q
  | [], _, h, _ => by simp at h
  | x :: l, c, h, k => by
    by_cases px : p x
    · simp [List.find?, px] at h; subst h; simp [px, k]
    · simp [List.find?, px] at h
      have := count_erase h k; simp only [List.eraseP_cons, px, cond_false, List.countP_cons]; omega

theorem is_iff {k : Call} {n : Nat} : k.is n ↔ k.n = n ∧ k.phase ≠ .done := by simp [Call.is]

variable {c : Code} {asked yes : List Asked} {runs : List Run} {s : S} {jobs : Bool}

/-! ### What may happen to a state -/

/-- Calls may always be dropped. -/
theorem Good.sub (g : Good c asked yes runs s) {calls aside : List Call} (a : calls.Sublist s.calls) (b : aside.Sublist s.aside) :
    Good c asked yes runs { s with calls, aside } := by
  have m : ∀ k ∈ calls ++ aside, k ∈ s.calls ++ s.aside := fun k hk => by
    simp only [List.mem_append] at hk ⊢; exact hk.imp (a.subset ·) (b.subset ·)
  refine ⟨fun k hk => g.num k (m k hk), fun n => ?_, fun k hk => g.plain k (a.subset hk), fun k hk => g.held k (b.subset hk),
    fun k hk => g.allowed k (b.subset hk), fun n => ?_, fun r hr o => ⟨(g.over r hr o).1, fun k hk => (g.over r hr o).2 k (m k hk)⟩⟩
  · have := g.one n; have := a.countP_le (p := (·.is n)); have := b.countP_le (p := (·.is n)); simp only; omega
  · have := g.paid n; have := b.countP_le (p := (·.token n)); simp only; omega

theorem Good.for_jobs (g : Good c asked yes runs s) : Good c asked yes runs (s.for_jobs jobs) := by
  unfold S.for_jobs; split
  · exact g.sub List.filter_sublist List.filter_sublist
  · exact g

theorem Good.collect (g : Good c asked yes runs s) : Good c asked yes runs (s.collect jobs) := by
  unfold S.collect
  refine (g.for_jobs (jobs := jobs)).sub ?_ List.filter_sublist
  split; exact List.nil_sublist _; exact List.Sublist.refl _

/-- Calls may change where they are, if none of them becomes held or allowed by it. -/
theorem Good.moved (g : Good c asked yes runs s) (f h : Call → Call)
    (same : ∀ e ∈ [f, h], ∀ k, (e k).n = k.n ∧ (e k).what = k.what ∧ (e k).say = k.say ∧ (k.phase = .done → (e k).phase = .done)
      ∧ (∀ u, (e k).phase = .held u → k.phase = .held u) ∧ (∀ u, (e k).phase = .allowed u → k.phase = .allowed u))
    (over : ∀ e ∈ [f, h], ∀ k, (e k).phase = .waiting → k.phase ≠ .waiting → ∀ r ∈ runs, r.once c → r.n ≠ k.n) :
    Good c asked yes runs { s with calls := s.calls.map f, aside := s.aside.map h } := by
  have live : ∀ e ∈ [f, h], ∀ n k, (e k).is n → k.is n := fun e he n k a => by
    obtain ⟨x, _, _, y, _⟩ := same e he k
    rw [is_iff] at a ⊢; exact ⟨x ▸ a.1, fun d => a.2 (y d)⟩
  have back : ∀ k ∈ s.calls.map f ++ s.aside.map h, ∃ e ∈ [f, h], ∃ k' ∈ s.calls ++ s.aside, e k' = k := fun k hk => by
    simp only [List.mem_append, List.mem_map] at hk
    rcases hk with ⟨k', a, b⟩ | ⟨k', a, b⟩
    · exact ⟨f, by simp, k', by simp [a], b⟩
    · exact ⟨h, by simp, k', by simp [a], b⟩
  refine ⟨fun k hk => ?_, fun n => ?_, fun k hk => ?_, fun k hk u p => ?_, fun k hk u p => ?_, fun n => ?_, fun r hr o => ⟨(g.over r hr o).1, fun k hk l => ?_⟩⟩
  · obtain ⟨e, he, k', a, rfl⟩ := back k hk; rw [(same e he k').1]; exact g.num k' a
  · have := g.one n
    have := count_map (p := (·.is n)) (q := (·.is n)) (live f (by simp) n) s.calls
    have := count_map (p := (·.is n)) (q := (·.is n)) (live h (by simp) n) s.aside
    simp only; omega
  · simp only [List.mem_map] at hk; obtain ⟨k', a, rfl⟩ := hk
    have p := g.plain k' a
    obtain ⟨_, _, _, _, x, y⟩ := same f (by simp) k'
    cases e : (f k').phase <;> simp [Phase.isAllowed, Phase.isHeld]
    · simp [x _ e, Phase.isHeld] at p
    · simp [y _ e, Phase.isAllowed] at p
  · simp only [List.mem_map] at hk; obtain ⟨k', a, rfl⟩ := hk
    obtain ⟨x, y, _, _, z, _⟩ := same h (by simp) k'
    rw [x, y]; exact g.held k' a u (z u p)
  · simp only [List.mem_map] at hk; obtain ⟨k', a, rfl⟩ := hk
    obtain ⟨x, y, _, _, _, z⟩ := same h (by simp) k'
    rw [x, y]; exact g.allowed k' a u (z u p)
  · have := g.paid n
    have : (s.aside.map h).countP (·.token n) ≤ s.aside.countP (·.token n) := count_map (fun k t => by
      obtain ⟨x, _, _, _, _, z⟩ := same h (by simp) k
      simp only [Call.token, Bool.and_eq_true, beq_iff_eq] at t ⊢
      refine ⟨x ▸ t.1, ?_⟩
      cases e : (h k).phase <;> simp [e, Phase.isAllowed] at t ⊢
      simp [z _ e]) _
    simp only; omega
  · obtain ⟨e, he, k', a, rfl⟩ := back k hk
    obtain ⟨x, _, z, d, hh, al⟩ := same e he k'
    have l' := live e he _ _ l
    obtain ⟨p, q⟩ := (g.over r hr o).2 k' a l'
    refine ⟨z ▸ p, ?_⟩
    have nw : (e k').phase ≠ .waiting := fun w => over e he k' w (by rcases q with q | q <;> simp [q]) r hr o (is_iff.1 l').1.symm
    have nd := (is_iff.1 l).2
    cases e' : (e k').phase with
    | waiting => exact absurd e' nw
    | done => exact absurd e' nd
    | started => simp
    | unread => simp
    | held u => have := hh u e'; rcases q with q | q <;> simp [q] at this
    | allowed u => have := al u e'; rcases q with q | q <;> simp [q] at this

/-- `set_phase` to anything but held or allowed. Back to waiting only what may run again. -/
theorem Good.phase (g : Good c asked yes runs s) (n : Nat) (p : Phase) (h : ¬ p.isHeld ∧ ¬ p.isAllowed)
    (over : p = .waiting → ∀ r ∈ runs, r.once c → r.n ≠ n) :
    Good c asked yes runs { s with calls := put n p s.calls, aside := put n p s.aside } := by
  refine g.moved _ _ (fun e he k => ?_) (fun e he k w nw r hr o x => ?_)
  · have : e = fun c => if c.is n then { c with phase := p } else c := by simpa using he
    subst this; simp only; split
    · rename_i l
      refine ⟨rfl, rfl, rfl, fun d => absurd d (is_iff.1 l).2, fun u e => ?_, fun u e => ?_⟩
      · simp only at e; subst e; simp [Phase.isHeld] at h
      · simp only at e; subst e; simp [Phase.isAllowed] at h
    · simp
  · have : e = fun c => if c.is n then { c with phase := p } else c := by simpa using he
    subst this; simp only at w; split at w
    · rename_i l; exact over w r hr o (x.trans (is_iff.1 l).1)
    · exact nw w

/-- What was asked, answered and done only grows. Runs may be added that count for nothing. -/
theorem Good.grown (g : Good c asked yes runs s) {asked' yes' : List Asked} {runs' : List Run}
    (a : ∀ y ∈ asked, y ∈ asked') (b : ∀ y ∈ yes, y ∈ yes') (d : ∀ n, yes.countP (·.n == n) ≤ yes'.countP (·.n == n))
    (r : ∀ n, runs'.countP (·.used c n) ≤ runs.countP (·.used c n)) (o : ∀ r ∈ runs', r.once c → r ∈ runs) :
    Good c asked' yes' runs' s :=
  ⟨g.num, g.one, g.plain, fun k hk u p => a _ (g.held k hk u p), fun k hk u p => b _ (g.allowed k hk u p),
   fun n => by have := g.paid n; have := d n; have := r n; omega, fun x hx ho => g.over x (o x hx ho) ho⟩

/-! ### The events that matter -/

theorem number_mem : ∀ {ws : List Wish} {f : Nat} {k}, k ∈ number f ws → f < k.n ∧ k.n ≤ f + ws.length ∧ k.phase = .waiting
  | [], _, _, h => by simp [number] at h
  | w :: ws, f, k, h => by
    simp only [number, List.mem_cons] at h
    rcases h with rfl | h
    · simp
    · have := number_mem h; simp only [List.length_cons]; exact ⟨by omega, by omega, this.2.2⟩

theorem number_count (n : Nat) : ∀ (ws : List Wish) (f : Nat), (number f ws).countP (·.is n) ≤ if f < n ∧ n ≤ f + ws.length then 1 else 0
  | [], f => by simp [number]
  | w :: ws, f => by
    have r := number_count n ws (f + 1)
    simp only [number, List.countP_cons, List.length_cons]
    by_cases e : f + 1 = n
    · subst e
      have : (number (f + 1) ws).countP (·.is (f + 1)) = 0 := count_zero fun a ha l => by
        have := number_mem ha; have := (is_iff.1 l).1; omega
      rw [this]; split <;> split <;> omega
    · have : Call.is { n := f + 1, what := w.what, say := w.say, job := w.job, code := w.code } n = false := by simp [Call.is, e]
      rw [this]; simp only [Bool.false_eq_true, if_false]; split at r <;> split <;> omega

/-- New calls have new numbers. -/
theorem Good.more (g : Good c asked yes runs s) (calls aside : List Wish) :
    Good c asked yes runs { numbered := s.numbered + calls.length + aside.length, calls := s.calls ++ number s.numbered calls,
                            aside := s.aside ++ number (s.numbered + calls.length) aside } := by
  have m : ∀ k ∈ (s.calls ++ number s.numbered calls) ++ (s.aside ++ number (s.numbered + calls.length) aside),
      k ∈ s.calls ++ s.aside ∨ s.numbered < k.n ∧ k.n ≤ s.numbered + calls.length + aside.length ∧ k.phase = .waiting := fun k hk => by
    simp only [List.mem_append] at hk ⊢
    rcases hk with (h | h) | (h | h)
    · exact Or.inl (Or.inl h)
    · have := number_mem h; exact Or.inr ⟨this.1, by omega, this.2.2⟩
    · exact Or.inl (Or.inr h)
    · have := number_mem h; exact Or.inr ⟨by omega, this.2.1, this.2.2⟩
  refine ⟨fun k hk => ?_, fun n => ?_, fun k hk => ?_, fun k hk u p => ?_, fun k hk u p => ?_, fun n => ?_, fun r hr o => ⟨?_, fun k hk l => ?_⟩⟩
  · rcases m k hk with h | h
    · have := g.num k h; simp only; omega
    · exact h.2.1
  · have a := g.one n; have b := number_count n calls s.numbered; have d := number_count n aside (s.numbered + calls.length)
    simp only [List.countP_append]
    by_cases old : n ≤ s.numbered
    · rw [if_neg (by omega)] at b d; omega
    · have z : s.calls.countP (·.is n) = 0 := count_zero fun k hk l => by
        have := g.num k (by simp [hk]); have := (is_iff.1 l).1; omega
      have z' : s.aside.countP (·.is n) = 0 := count_zero fun k hk l => by
        have := g.num k (by simp [hk]); have := (is_iff.1 l).1; omega
      split at b <;> split at d <;> omega
  · simp only [List.mem_append] at hk
    rcases hk with h | h; exact g.plain k h; simp [(number_mem h).2.2, Phase.isAllowed, Phase.isHeld]
  · simp only [List.mem_append] at hk
    rcases hk with h | h; exact g.held k h u p; simp [(number_mem h).2.2] at p
  · simp only [List.mem_append] at hk
    rcases hk with h | h; exact g.allowed k h u p; simp [(number_mem h).2.2] at p
  · have := g.paid n
    have : (number (s.numbered + calls.length) aside).countP (·.token n) = 0 := count_zero fun k hk t => by
      simp [Call.token, (number_mem hk).2.2, Phase.isAllowed] at t
    simp only [List.countP_append]; omega
  · have := (g.over r hr o).1; simp only; omega
  · rcases m k hk with h | h
    · exact (g.over r hr o).2 k h l
    · have := (g.over r hr o).1; have := (is_iff.1 l).1; omega

theorem Good.other (g : Good c asked yes runs s) (calls aside : List Wish) (dropped : List Nat) :
    Good c asked yes runs (apply jobs s (.other calls aside dropped)) :=
  (g.sub (calls := s.calls.filter fun c => !dropped.contains c.n) (aside := s.aside.filter fun c => !dropped.contains c.n)
    List.filter_sublist List.filter_sublist).more calls aside

theorem Good.finished (g : Good c asked yes runs s) (n : Nat) : Good c asked yes runs (apply jobs s (.finished n)) :=
  (g.phase n .done (by simp [Phase.isHeld, Phase.isAllowed]) (by simp)).collect

theorem Good.fetched (g : Good c asked yes runs s) (n : Nat) : Good c asked yes runs (apply jobs s (.fetched n)) := by
  simp only [apply]; split
  · exact (g.sub (calls := s.calls.filter (·.n != n)) (aside := s.aside.filter (·.n != n)) List.filter_sublist List.filter_sublist).for_jobs
  · exact g.phase n .unread (by simp [Phase.isHeld, Phase.isAllowed]) (by simp)

theorem Good.halted (g : Good c asked yes runs s) (job : Nat) : Good c asked yes runs (apply jobs s (.halted job)) := by
  simp only [apply]
  refine Good.sub (Good.collect (g.moved _ _ (fun e he k => ?_) (fun e he k w nw => ?_))) (List.Sublist.refl _) List.filter_sublist
  · simp only [List.mem_cons, List.not_mem_nil, or_false] at he
    rcases he with rfl | rfl
    · simp
    · simp only; split <;> simp
  · simp only [List.mem_cons, List.not_mem_nil, or_false] at he
    rcases he with rfl | rfl
    · simp at w
    · simp only at w; split at w
      · simp at w
      · exact absurd w nw

theorem answers_mem {n : Nat} {y : Asked} : ∀ {l : List Call}, y ∈ answers n l → ∃ k ∈ l, k.n = n ∧ k.phase = .held y.until_ ∧ y = ⟨k.n, k.what, y.until_⟩ := by
  intro l h
  simp only [answers, List.mem_filterMap] at h
  obtain ⟨k, hk, e⟩ := h
  refine ⟨k, hk, ?_⟩
  split at e
  · rename_i u p; split at e
    · rename_i q; simp only [beq_iff_eq] at q; simp only [Option.some.injEq] at e; subst e; exact ⟨q, p, by simp [q]⟩
    · simp at e
  · simp at e

theorem token_of {c : Call} {m : Nat} : c.token m = (c.n == m && c.phase.isAllowed) := rfl

theorem answers_cons (n : Nat) (k : Call) (l : List Call) :
    answers n (k :: l) = (match k.phase with | .held u => if k.n == n then [⟨n, k.what, u⟩] else [] | _ => []) ++ answers n l := by
  simp only [answers, List.filterMap_cons]
  cases k.phase <;> simp only [List.nil_append]
  split <;> rename_i q <;> split at q <;> simp_all

theorem answers_count (n m : Nat) : ∀ l : List Call,
    (l.map (hear n true)).countP (·.token m) ≤ l.countP (·.token m) + (answers n l).countP (·.n == m)
  | [] => by simp
  | k :: l => by
    have r := answers_count n m l
    simp only [List.map_cons, List.countP_cons]
    rw [answers_cons, List.countP_append]
    have o : (if (hear n true k).token m = true then 1 else 0) ≤ (if k.token m = true then 1 else 0)
        + (match k.phase with | .held u => if k.n == n then [(⟨n, k.what, u⟩ : Asked)] else [] | _ => []).countP (fun y : Asked => y.n == m) := by
      unfold hear
      cases p : k.phase <;> simp only [List.countP_nil, Nat.add_zero, Nat.le_refl]
      by_cases q : k.n = n
      · subst q; by_cases w : k.n = m <;> simp [token_of, w, Phase.isAllowed]
      · simp [q]
    omega

/-- The owner answers. What was held for a yes has one now, and the yes is counted. -/
theorem Good.answered (g : Good c asked yes runs s) (n : Nat) (b : Bool) :
    Good c asked (if b then answers n s.aside ++ yes else yes) runs (apply jobs s (.answered n b)) := by
  simp only [apply]
  refine Good.collect ?_
  have live : ∀ m, ∀ k : Call, (hear n b k).is m → k.is m := by
    intro m k l
    rw [is_iff] at l ⊢; unfold hear at l
    cases p : k.phase <;> simp only [p] at l ⊢ <;> first | exact l | (split at l <;> exact ⟨l.1, by simp⟩)
  refine ⟨fun k hk => ?_, fun m => ?_, g.plain, fun k hk u p => ?_, fun k hk u p => ?_, fun m => ?_, fun r hr o => ⟨(g.over r hr o).1, fun k hk l => ?_⟩⟩
  · simp only [List.mem_append, List.mem_map] at hk
    rcases hk with h | ⟨k', h, rfl⟩
    · exact g.num k (by simp [h])
    · have := g.num k' (by simp [h]); unfold hear; split <;> (try split) <;> exact this
  · have := g.one m
    have := count_map (p := (·.is m)) (q := (·.is m)) (live m) s.aside
    simp only; omega
  · simp only [List.mem_map] at hk; obtain ⟨k', h, rfl⟩ := hk
    revert p; unfold hear; split
    · rename_i v q; split
      · cases b <;> simp
      · intro p; exact g.held k' h u p
    · intro p; exact g.held k' h u p
  · simp only [List.mem_map] at hk; obtain ⟨k', h, rfl⟩ := hk
    revert p; unfold hear; split
    · rename_i v q; split
      · rename_i e; cases b
        · simp
        · intro p; simp only [if_true, Phase.allowed.injEq] at p; subst p
          simp only [if_true, List.mem_append]; left
          simp only [beq_iff_eq] at e
          simp only [answers, List.mem_filterMap]; exact ⟨k', h, by simp [q, e]⟩
      · intro p; simp [q] at p
    · intro p; have := g.allowed k' h u p; split <;> simp [this]
  · have a := g.paid m
    cases b
    · simp only [Bool.false_eq_true, if_false]
      have : (s.aside.map (hear n false)).countP (·.token m) ≤ s.aside.countP (·.token m) :=
        count_map (p := fun k : Call => k.token m) (q := fun k : Call => k.token m) (fun k t => by
          revert t; unfold hear; split
          · split
            · simp [Call.token, Phase.isAllowed]
            · exact id
          · exact id) _
      omega
    · have := answers_count n m s.aside
      simp only [if_true, List.countP_append]
      omega
  · simp only [List.mem_append, List.mem_map] at hk
    rcases hk with h | ⟨k', h, rfl⟩
    · exact (g.over r hr o).2 k (by simp [h]) l
    · have x := (g.over r hr o).2 k' (by simp [h]) (live _ _ l)
      unfold hear; split
      · rename_i u p; rcases x.2 with q | q <;> simp [p] at q
      · exact x

/-! ### A call runs, or is held back -/

/-- What `next` gives to run is there, and is the only one with its number that isn't over. -/
theorem ready_is {n : Nat} {now : Int} {k : Call} {a : Bool} (h : ready s n now = some (k, a)) :
    k.is n ∧ ((k ∈ s.aside ∧ (a = false ∧ k.phase = .waiting ∨ a = true ∧ ∃ u, k.phase = .allowed u ∧ now < u)) ∨
      (k ∈ s.calls ∧ a = false ∧ k.phase = .waiting)) := by
  unfold ready at h
  split at h
  · rename_i x f
    have m := List.mem_of_find?_eq_some f
    have p := List.find?_some f
    simp only [Bool.and_eq_true, beq_iff_eq, Bool.or_eq_true] at p
    split at h
    · rename_i u q
      split at h <;> simp only [Option.some.injEq, Prod.mk.injEq, reduceCtorEq] at h
      obtain ⟨rfl, rfl⟩ := h
      exact ⟨is_iff.2 ⟨p.1, by simp [q]⟩, Or.inl ⟨m, Or.inr ⟨rfl, u, q, by assumption⟩⟩⟩
    · rename_i no
      simp only [Option.some.injEq, Prod.mk.injEq] at h
      obtain ⟨rfl, rfl⟩ := h
      have w : x.phase = .waiting := by
        rcases p.2 with w | w
        · exact w
        · split at w
          · rename_i u q; exact absurd q (no u)
          · simp at w
      exact ⟨is_iff.2 ⟨p.1, by simp [w]⟩, Or.inl ⟨m, Or.inl ⟨rfl, w⟩⟩⟩
  · simp only [Option.map_eq_some_iff, Prod.mk.injEq] at h
    obtain ⟨x, f, rfl, rfl⟩ := h
    have m := List.mem_of_find?_eq_some f
    have p := List.find?_some f
    simp only [Bool.and_eq_true, beq_iff_eq] at p
    exact ⟨is_iff.2 ⟨p.1, by simp [p.2]⟩, Or.inr ⟨m, rfl, p.2⟩⟩

theorem Good.same (g : Good c asked yes runs s) {n : Nat} {a b : Call} (ha : a ∈ s.calls ++ s.aside) (hb : b ∈ s.calls ++ s.aside)
    (la : a.is n) (lb : b.is n) : a = b :=
  only (p := (·.is n)) (by rw [List.countP_append]; exact g.one n) ha hb la lb

/-- What waits for its turn has never run, or may run again. -/
theorem Good.fresh (g : Good c asked yes runs s) {n : Nat} {k : Call} (h : k ∈ s.calls ++ s.aside) (l : k.is n)
    (w : k.phase ≠ .started ∧ k.phase ≠ .unread) : ∀ r ∈ runs, r.once c → r.n ≠ n := fun r hr o e => by
  have := ((g.over r hr o).2 k h (e ▸ l)).2; rcases this with q | q
  · exact w.1 q
  · exact w.2 q

/-- It is written down that a call runs. If it needed a yes, that yes is gone with it. -/
theorem Good.started (g : Good c asked yes runs s) {r : Run} {k : Call} (h : k ∈ s.calls ++ s.aside) (l : k.is r.n)
    (say : r.say = k.say)
    (t : r.needs → k ∈ s.aside ∧ k.phase.isAllowed) : Good c asked yes (r :: runs) (apply jobs s (.started r.n)) := by
  have p := g.phase r.n .started (by simp [Phase.isHeld, Phase.isAllowed]) (by simp)
  have started : ∀ a ∈ put r.n .started s.calls ++ put r.n .started s.aside, a.is r.n → a.phase = .started ∧ a.say = k.say := fun a ha la => by
    simp only [put, ← List.map_append, List.mem_map] at ha; obtain ⟨b, hb, rfl⟩ := ha
    by_cases q : b.is r.n
    · rw [if_pos q]; exact ⟨rfl, by rw [g.same hb h q l]⟩
    · rw [if_neg q] at la; exact absurd la q
  refine ⟨p.num, p.one, p.plain, p.held, p.allowed, fun n => ?_, fun x hx o => ?_⟩
  · have a := g.paid n; have b := p.paid n
    simp only [apply, List.countP_cons]
    by_cases u : r.used c n
    · simp only [u, if_true]
      simp only [Run.used, Bool.and_eq_true, beq_iff_eq] at u
      obtain ⟨⟨rfl, needs⟩, _⟩ := u
      have z : (put r.n .started s.aside).countP (·.token r.n) = 0 := count_zero fun a ha t => by
        simp only [Call.token, Bool.and_eq_true, beq_iff_eq] at t
        have la : a.is r.n := is_iff.2 ⟨t.1, fun d => by simp [d, Phase.isAllowed] at t⟩
        have := (started a (by simp [ha]) la).1; simp [this, Phase.isAllowed] at t
      have pos : 0 < s.aside.countP (·.token r.n) :=
        List.countP_pos_iff.2 ⟨k, (t needs).1, by simp [Call.token, (is_iff.1 l).1, (t needs).2]⟩
      omega
    · simp only [u]; exact b
  · rcases List.mem_cons.1 hx with rfl | hx
    · refine ⟨by have := g.num k h; have := (is_iff.1 l).1; simp only [apply]; omega, fun a ha la => ?_⟩
      have := started a ha la
      simp only [Run.once, Bool.and_eq_true, Bool.not_eq_true'] at o
      exact ⟨by rw [this.2, ← say]; exact o.1, Or.inl this.1⟩
    · exact p.over x hx o

/-- A call is held back, and the owner is asked about exactly that. -/
theorem Good.asks (g : Good c asked yes runs s) {n : Nat} {k : Call} (h : k ∈ s.calls ++ s.aside) (l : k.is n)
    (w : k.phase = .waiting) (u : Int) : Good c (⟨n, k.what, u⟩ :: asked) yes runs (apply jobs s (.held n u)) := by
  have more : Good c (⟨n, k.what, u⟩ :: asked) yes runs s :=
    g.grown (fun _ => List.mem_cons_of_mem _) (fun _ => id) (fun _ => Nat.le_refl _) (fun _ => Nat.le_refl _) (fun _ h _ => h)
  have fresh := g.fresh h l ⟨by simp [w], by simp [w]⟩
  have kn := (is_iff.1 l).1
  simp only [apply]
  split
  · -- It waits beside the turn: words to somebody else, or a call that already had a yes once.
    rename_i no
    have live : ∀ m, ∀ a : Call, (if a.n == n && a.phase == .waiting then { a with phase := .held u } else a : Call).is m → a.is m := fun m a la => by
      split at la
      · rename_i q; simp only [Bool.and_eq_true, beq_iff_eq] at q; exact is_iff.2 ⟨(is_iff.1 la).1, by simp [q.2]⟩
      · exact la
    refine ⟨fun a ha => ?_, fun m => ?_, more.plain, fun a ha v p => ?_, fun a ha v p => ?_, fun m => ?_, fun r hr o => ⟨(more.over r hr o).1, fun a ha la => ?_⟩⟩
    · simp only [List.mem_append, List.mem_map] at ha
      rcases ha with h | ⟨b, h, rfl⟩
      · exact more.num a (by simp [h])
      · have := more.num b (by simp [h]); split <;> exact this
    · have := g.one m
      have := count_map (p := (·.is m)) (q := (·.is m)) (live m) s.aside
      simp only; omega
    · simp only [List.mem_map] at ha; obtain ⟨b, hb, rfl⟩ := ha
      split at p
      · rename_i q; simp only [Bool.and_eq_true, beq_iff_eq] at q
        simp only [Phase.held.injEq] at p; subst p
        have e := g.same (by simp [hb]) h (is_iff.2 ⟨q.1, by simp [q.2]⟩) l
        simp [e, kn, w]
      · rename_i q; simp only [q]; exact more.held b hb v p
    · simp only [List.mem_map] at ha; obtain ⟨b, hb, rfl⟩ := ha
      split at p
      · simp at p
      · rename_i q; simp only [q]; exact more.allowed b hb v p
    · have := g.paid m
      have := count_map (p := fun k : Call => k.token m) (q := fun k : Call => k.token m)
        (f := fun a => if a.n == n && a.phase == .waiting then { a with phase := .held u } else a) (fun a t => by
          simp only at t ⊢; split at t
          · simp [Call.token, Phase.isAllowed] at t
          · exact t) s.aside
      simp only; omega
    · simp only [List.mem_append, List.mem_map] at ha
      rcases ha with h | ⟨b, h, rfl⟩
      · exact (more.over r hr o).2 a (by simp [h]) la
      · split at la
        · rename_i q; simp only [Bool.and_eq_true, beq_iff_eq] at q
          exact absurd ((is_iff.1 la).1.symm.trans q.1) (fresh r hr o)
        · rename_i q; simp only [q]; exact (more.over r hr o).2 b (by simp [h]) la
  · rename_i x f
    have xm := List.mem_of_find?_eq_some f
    have xn : x.n = n := by have := List.find?_some f; simpa using this
    split
    · exact more
    · rename_i nd; simp only [beq_iff_eq] at nd
      have xl : x.is n := is_iff.2 ⟨xn, nd⟩
      have e : x = k := g.same (by simp [xm]) h xl l
      have pos : 0 < s.calls.countP (·.is n) := List.countP_pos_iff.2 ⟨x, xm, xl⟩
      have ones := g.one n
      -- Whatever is left of the lists, with one more that is held.
      have key : ∀ {calls aside : List Call}, Good c (⟨n, k.what, u⟩ :: asked) yes runs { s with calls, aside } →
          calls.countP (·.is n) = 0 → aside.countP (·.is n) = 0 →
          Good c (⟨n, k.what, u⟩ :: asked) yes runs { s with calls, aside := aside ++ [{ x with phase := .held u }] } := by
        intro calls aside g' zc za
        have hold : ∀ m, Call.is { x with phase := .held u } m = (n == m) := fun m => by simp [Call.is, xn]
        refine ⟨fun a ha => ?_, fun m => ?_, g'.plain, fun a ha v p => ?_, fun a ha v p => ?_, fun m => ?_, fun r hr o => ⟨(g'.over r hr o).1, fun a ha la => ?_⟩⟩
        · simp only [List.mem_append, List.mem_singleton] at ha
          rcases ha with ha | ha | rfl
          · exact g'.num a (by simp [ha])
          · exact g'.num a (by simp [ha])
          · exact g.num x (by simp [xm])
        · have := g'.one m
          simp only [List.countP_append, List.countP_singleton, hold] at this ⊢
          by_cases q : n = m
          · subst q; simp [zc, za]
          · simp [q]; exact this
        · simp only [List.mem_append, List.mem_singleton] at ha
          rcases ha with ha | rfl
          · exact g'.held a ha v p
          · simp only [Phase.held.injEq] at p; subst p; simp [e, kn]
        · simp only [List.mem_append, List.mem_singleton] at ha
          rcases ha with ha | rfl
          · exact g'.allowed a ha v p
          · simp at p
        · have := g'.paid m
          have z : Call.token { x with phase := .held u } m = false := by simp [Call.token, Phase.isAllowed]
          simp only [List.countP_append, List.countP_singleton, z] at this ⊢; simpa using this
        · simp only [List.mem_append, List.mem_singleton] at ha
          rcases ha with ha | ha | rfl
          · exact (g'.over r hr o).2 a (by simp [ha]) la
          · exact (g'.over r hr o).2 a (by simp [ha]) la
          · rw [hold] at la; exact absurd (by simpa using la : n = r.n).symm (fresh r hr o)
      split
      · have er := count_erase (p := (·.n == n)) (q := (·.is n)) f xl
        have g' := more.sub (calls := s.calls.eraseP (·.n == n)) (aside := s.aside) List.eraseP_sublist (List.Sublist.refl _)
        exact (key g' (by omega) (by omega)).for_jobs
      · have none : ∀ l : List Call, (put n .done l).countP (·.is n) = 0 := fun l => count_zero fun a ha la => by
          simp only [put, List.mem_map] at ha; obtain ⟨b, _, rfl⟩ := ha
          by_cases q : b.is n
          · rw [if_pos q] at la; simp [Call.is] at la
          · rw [if_neg q] at la; exact absurd la q
        have g' := more.phase n .done (by simp [Phase.isHeld, Phase.isAllowed]) (by simp)
        exact (key g' (none _) (none _)).collect

theorem Good.recover (g : Good c asked yes runs s) : Good c asked yes runs (recover jobs s) := by
  unfold Approval.recover
  have all : ∀ k ∈ (s.calls ++ s.aside).filter (·.phase == .started), k.say → ∀ r ∈ runs, r.once c → r.n ≠ k.n := fun k hk say r hr o e => by
    simp only [List.mem_filter, beq_iff_eq] at hk
    have := ((g.over r hr o).2 k hk.1 (is_iff.2 ⟨e.symm, by simp [hk.2]⟩)).1; simp [this] at say
  generalize (s.calls ++ s.aside).filter (·.phase == .started) = l at all
  induction l generalizing s with
  | nil => exact g
  | cons k l ih =>
    simp only [List.foldl_cons]
    refine ih ?_ fun k' hk' => all k' (by simp [hk'])
    by_cases y : k.say
    · simp only [y, if_true]
      exact g.phase k.n .waiting (by simp [Phase.isHeld, Phase.isAllowed]) fun _ => all k (by simp) y
    · simp only [y]; exact g.finished k.n

/-! ### Lives -/

theorem Inv.quiet {w : World} (i : Inv c w) {m : S} (g : Good c w.asked w.yes w.runs m) : Inv c { w with mem := m } :=
  ⟨g, i.disk, i.backed, i.shown, i.single⟩

theorem Inv.step {w w' : World} (i : Inv c w) (d : Do) (h : step c jobs w d = some w') : Inv c w' := by
  cases d with
  | answer n b =>
    simp only [Approval.step, Option.some.injEq] at h; subst h
    have grow : ∀ y ∈ w.yes, y ∈ (if b then answers n w.mem.aside ++ w.yes else w.yes) := fun y hy => by split <;> simp [hy]
    refine ⟨i.mem.answered n b, i.disk.grown (fun _ => id) grow (fun m => ?_) (fun _ => Nat.le_refl _) (fun _ h _ => h), fun r hr q => ?_, fun y hy => ?_, i.single⟩
    · split
      · rw [List.countP_append]; omega
      · exact Nat.le_refl _
    · obtain ⟨y, hy, z⟩ := i.backed r hr q; exact ⟨y, grow y hy, z⟩
    · simp only at hy; split at hy
      · rcases List.mem_append.1 hy with hy | hy
        · obtain ⟨k, hk, _, p, e⟩ := answers_mem hy; rw [e]; exact i.mem.held k hk _ p
        · exact i.shown y hy
      · exact i.shown y hy
  | run n now needs looks within =>
    simp only [Approval.step] at h
    split at h
    · simp at h
    · rename_i k a f
      obtain ⟨l, at_⟩ := ready_is f
      have kn := (is_iff.1 l).1
      have there : k ∈ w.mem.calls ++ w.mem.aside := by simp only [List.mem_append]; exact at_.elim (fun x => Or.inr x.1) (fun x => Or.inl x.1)
      have idle : k.phase ≠ .started ∧ k.phase ≠ .unread := by
        rcases at_ with ⟨_, ⟨_, p⟩ | ⟨_, u, p, _⟩⟩ | ⟨_, _, p⟩ <;> simp [p]
      split at h
      · -- It needs a yes, and has none.
        rename_i q; simp only [Bool.and_eq_true, Bool.not_eq_true'] at q
        have p : k.phase = .waiting := by
          rcases at_ with ⟨_, ⟨_, p⟩ | ⟨x, _⟩⟩ | ⟨_, _, p⟩
          · exact p
          · simp [x] at q
          · exact p
        simp only [Option.some.injEq] at h; subst h
        have g := i.mem.asks (jobs := jobs) there l p (now + within)
        exact ⟨g, g, i.backed, fun y hy => List.mem_cons_of_mem _ (i.shown y hy), i.single⟩
      · rename_i q; simp only [Bool.and_eq_true, Bool.not_eq_true', not_and, Bool.not_eq_false] at q
        have token : needs → k ∈ w.mem.aside ∧ ∃ u, k.phase = .allowed u ∧ now < u := fun y => by
          have t := q y
          rcases at_ with ⟨m, ⟨x, _⟩ | ⟨_, u, p, v⟩⟩ | ⟨_, x, _⟩
          · simp [x] at t
          · exact ⟨m, u, p, v⟩
          · simp [x] at t
        have backed : ∀ r ∈ (⟨n, k.what, now, needs, looks, k.say⟩ : Run) :: w.runs, r.needs → ∃ y ∈ w.yes, y.n = r.n ∧ y.what = r.what ∧ r.now < y.until_ := by
          intro r hr y
          rcases List.mem_cons.1 hr with rfl | hr
          · obtain ⟨m, u, p, v⟩ := token y
            exact ⟨_, i.mem.allowed k m u p, kn, rfl, v⟩
          · exact i.backed r hr y
        have single : (∀ r ∈ w.runs, r.once c → r.n ≠ n) → ∀ m, ((⟨n, k.what, now, needs, looks, k.say⟩ : Run) :: w.runs).countP (fun r => r.n == m && r.once c) ≤ 1 := by
          intro no m
          have := i.single m
          rw [List.countP_cons]
          split
          · rename_i z; simp only [Bool.and_eq_true, beq_iff_eq] at z
            have : w.runs.countP (fun r => r.n == m && r.once c) = 0 := count_zero fun r hr t => by
              simp only [Bool.and_eq_true, beq_iff_eq] at t; exact no r hr t.2 (t.1.trans z.1.symm)
            omega
          · omega
        split at h
        · -- It only looks, and nothing is written down before.
          rename_i lk; simp only [Bool.and_eq_true, Bool.not_eq_true'] at lk
          simp only [Option.some.injEq] at h; subst h
          have z : (c.looks && needs) = false := by
            cases y : needs
            · simp
            · rw [y] at q; have := q rfl; simp [this] at lk; simp [lk.2]
          have quiet : Run.once c ⟨n, k.what, now, needs, looks, k.say⟩ = false := by simp [Run.once, lk.1, z]
          have g : ∀ {s : S}, Good c w.asked w.yes w.runs s → Good c w.asked w.yes (⟨n, k.what, now, needs, looks, k.say⟩ :: w.runs) s := fun g =>
            g.grown (fun _ => id) (fun _ => id) (fun _ => Nat.le_refl _) (fun m => by
              have : Run.used c ⟨n, k.what, now, needs, looks, k.say⟩ m = false := by
                cases y : needs
                · simp [Run.used]
                · rw [y] at z; simp at z; simp [Run.used, lk.1, z]
              rw [List.countP_cons, this]; simp) (fun r hr o => by
                rcases List.mem_cons.1 hr with rfl | hr
                · rw [quiet] at o; exact absurd o (by simp)
                · exact hr)
          exact ⟨g i.mem, g i.disk, backed, i.shown, single (i.mem.fresh there l idle)⟩
        · simp only [Option.some.injEq] at h; subst h
          have g := i.mem.started (jobs := jobs) (r := ⟨n, k.what, now, needs, looks, k.say⟩) there l rfl fun y => by
            obtain ⟨m, u, p, _⟩ := token y; exact ⟨m, by simp [p, Phase.isAllowed]⟩
          exact ⟨g, g, backed, i.shown, single (i.mem.fresh there l idle)⟩
  | finish n => simp only [Approval.step, Option.some.injEq] at h; subst h; exact i.quiet (i.mem.finished n)
  | fetch n => simp only [Approval.step, Option.some.injEq] at h; subst h; exact i.quiet (i.mem.fetched n)
  | halt job => simp only [Approval.step, Option.some.injEq] at h; subst h; exact i.quiet (i.mem.halted job)
  | other a b d => simp only [Approval.step, Option.some.injEq] at h; subst h; exact i.quiet (i.mem.other a b d)
  | save => simp only [Approval.step, Option.some.injEq] at h; subst h; exact ⟨i.mem, i.mem, i.backed, i.shown, i.single⟩
  | crash => simp only [Approval.step, Option.some.injEq] at h; subst h; exact i.quiet i.disk.recover

theorem Inv.whole : ∀ (life : List (Bool × Do)) {w w' : World}, Inv c w → run c w life = some w' → Inv c w'
  | [], _, _, i, h => by simp [run] at h; exact h ▸ i
  | (jobs, d) :: ds, w, w', i, h => by
    simp only [run] at h
    cases e : Approval.step c jobs w d with
    | none => simp [e] at h
    | some v => simp [e] at h; exact Inv.whole ds (i.step d e) h

theorem Inv.first : Inv c {} := by
  have g : Good c [] [] [] {} := ⟨by simp, by simp, by simp, by simp, by simp, by simp, by simp⟩
  exact ⟨g, g, by simp, by simp, by simp⟩

/-- In every life, of any length, with crashes and answers at any time:

1. What needs a yes ran only after the owner said yes to that number, for exactly these words, and before it lapsed.
2. They were asked about exactly that before.
3. No yes is used for two runs. As the code is, that is for all but what only looks.
4. Nothing but `say` and what only looks runs twice, with a yes or without.  -/
theorem promised (c : Code) (life : List (Bool × Do)) (w : World) (h : run c {} life = some w) :
    (∀ r ∈ w.runs, r.needs → ∃ y ∈ w.yes, y.n = r.n ∧ y.what = r.what ∧ r.now < y.until_) ∧
    (∀ y ∈ w.yes, y ∈ w.asked) ∧
    (∀ n, w.runs.countP (·.used c n) ≤ w.yes.countP (·.n == n)) ∧
    (∀ n, w.runs.countP (fun r => r.n == n && r.once c) ≤ 1) := by
  have i := Inv.first.whole life h
  exact ⟨i.backed, i.shown, fun n => by have := i.mem.paid n; omega, i.single⟩

/-- One answer is at most one yes. -/
theorem one_yes (c : Code) (life : List (Bool × Do)) (w : World) (h : run c {} life = some w) (n : Nat) : (answers n w.mem.aside).length ≤ 1 := by
  have i := Inv.first.whole life h
  have := i.mem.one n
  have : ∀ l : List Call, (answers n l).length ≤ l.countP (·.is n) := by
    intro l; induction l with
    | nil => simp [answers]
    | cons k l ih =>
      rw [answers_cons, List.length_append, List.countP_cons]
      have : (match k.phase with | .held u => if k.n == n then [(⟨n, k.what, u⟩ : Asked)] else [] | _ => []).length ≤ if k.is n then 1 else 0 := by
        cases p : k.phase <;> simp only [List.length_nil, Nat.zero_le]
        by_cases q : k.n = n <;> simp [q, Call.is, p]
      omega
  have := this w.mem.aside
  omega

end Harness.Approval
