/-
A question to the owner is asked once, waits, and a yes to it counts. Without this a program that asks for ever, or one that
never hears the answer, would keep all of `promised` as well.
-/
import ApprovalProof
namespace Harness.Approval

/-- How many calls wait for the program. -/
def S.waits (s : S) : Nat := (s.calls ++ s.aside).countP (·.phase == .waiting)

theorem count_map_lt {α} {p : α → Bool} {f : α → α} (h : ∀ a, p (f a) → p a) : ∀ {l : List α} {k}, k ∈ l → p k → ¬ p (f k) →
    (l.map f).countP p < l.countP p
  | [], _, m, _, _ => by simp at m
  | x :: l, k, m, pk, nk => by
    have le := count_map (p := p) (q := p) (f := f) h l
    rcases List.mem_cons.1 m with rfl | m
    · rw [List.map_cons, List.countP_cons, List.countP_cons, if_pos pk, if_neg nk]; omega
    · have := count_map_lt h m pk nk
      simp only [List.map_cons, List.countP_cons]
      by_cases q : p (f x)
      · simp only [q, h x q, if_true]; omega
      · simp only [q, Bool.false_eq_true, if_false]; split <;> omega

theorem waits_le {s t : S} (a : t.calls.Sublist s.calls) (b : t.aside.Sublist s.aside) : t.waits ≤ s.waits :=
  (a.append b).countP_le

theorem jobs_less (s : S) (jobs : Bool) : (s.for_jobs jobs).waits ≤ s.waits := by
  unfold S.for_jobs; split
  · exact waits_le List.filter_sublist List.filter_sublist
  · exact Nat.le_refl _

theorem collect_less (s : S) (jobs : Bool) : (s.collect jobs).waits ≤ s.waits := by
  refine Nat.le_trans ?_ (jobs_less s jobs)
  unfold S.collect
  refine waits_le ?_ List.filter_sublist
  simp only; split
  · exact List.nil_sublist _
  · exact List.Sublist.refl _

/-- What is asked for waits for the owner from then on, and for nobody else. -/
def there (s : S) (n what : Nat) (u : Int) : Prop := ∃ k ∈ s.aside, k.n = n ∧ k.what = what ∧ k.phase = .held u

theorem there_jobs {s : S} {n what : Nat} {u : Int} (h : there s n what u) (jobs : Bool) : there (s.for_jobs jobs) n what u := by
  obtain ⟨k, m, a, b, p⟩ := h
  unfold S.for_jobs; split
  · exact ⟨k, List.mem_filter.2 ⟨m, by simp [gone, p]⟩, a, b, p⟩
  · exact ⟨k, m, a, b, p⟩

theorem there_collect {s : S} {n what : Nat} {u : Int} (h : there s n what u) (jobs : Bool) : there (s.collect jobs) n what u := by
  obtain ⟨k, m, a, b, p⟩ := there_jobs h jobs
  exact ⟨k, List.mem_filter.2 ⟨m, by simp [gone, p]⟩, a, b, p⟩

variable {c : Code} {asked yes : List Asked} {runs : List Run} {s : S} {jobs : Bool}

/-- No two calls of the turn have the same number. -/
structure Neat (s : S) : Prop where
  num : ∀ k ∈ s.calls, k.n ≤ s.numbered
  diff : (s.calls.map (·.n)).Nodup

theorem Neat.sub {s t : S} (h : Neat s) (a : t.calls.Sublist s.calls) (n : t.numbered = s.numbered) : Neat t :=
  ⟨fun k m => n ▸ h.num k (a.subset m), h.diff.sublist (a.map _)⟩

theorem Neat.moved {s t : S} (h : Neat s) {f : Call → Call} (e : t.calls = s.calls.map f) (n : t.numbered = s.numbered) (same : ∀ k, (f k).n = k.n) : Neat t := by
  refine ⟨fun k m => ?_, ?_⟩
  · rw [e, List.mem_map] at m; obtain ⟨x, hx, rfl⟩ := m; rw [same, n]; exact h.num x hx
  · rw [e, List.map_map, show ((·.n) ∘ f) = (·.n) from funext same]; exact h.diff

theorem Neat.for_jobs {s : S} (h : Neat s) (jobs : Bool) : Neat (s.for_jobs jobs) := by
  unfold S.for_jobs; split
  · exact h.sub List.filter_sublist rfl
  · exact h

theorem Neat.collect {s : S} (h : Neat s) (jobs : Bool) : Neat (s.collect jobs) := by
  refine (h.for_jobs jobs).sub ?_ rfl
  unfold S.collect; simp only; split
  · exact List.nil_sublist _
  · exact List.Sublist.refl _

theorem put_n (n : Nat) (p : Phase) (k : Call) : (if k.is n then { k with phase := p } else k : Call).n = k.n := by split <;> rfl

theorem number_nodup : ∀ (ws : List Wish) (f : Nat), ((number f ws).map (·.n)).Nodup
  | [], _ => by simp [number]
  | w :: ws, f => by
    simp only [number, List.map_cons, List.nodup_cons, number_nodup ws (f + 1), and_true]
    intro m; simp only [List.mem_map] at m; obtain ⟨k, hk, e⟩ := m
    have := (number_mem hk).1; omega

theorem Neat.apply {s : S} (h : Neat s) (jobs : Bool) (e : Event) : Neat (Approval.apply jobs s e) := by
  have put : ∀ n p a, Neat { s with calls := put n p s.calls, aside := a } := fun n p a => h.moved rfl rfl (put_n n p)
  cases e with
  | started n => exact put _ _ _
  | again n => exact put _ _ _
  | fetched n =>
    simp only [Approval.apply]; split
    · exact Neat.for_jobs (h.sub (t := { s with calls := s.calls.filter (·.n != n), aside := s.aside.filter (·.n != n) }) List.filter_sublist rfl) _
    · exact put _ _ _
  | finished n => exact (put _ _ _).collect _
  | held n u =>
    simp only [Approval.apply]; split
    · exact ⟨h.num, h.diff⟩
    · split
      · exact h
      · split
        · exact h
        · split
          · exact Neat.for_jobs (h.sub (t := { s with calls := s.calls.eraseP (·.n == n), aside := _ }) List.eraseP_sublist rfl) _
          · exact (put _ _ _).collect _
  | answered n y => exact Neat.collect (s := { s with aside := s.aside.map (hear n y) }) ⟨h.num, h.diff⟩ _
  | halted job =>
    have a := Neat.collect (h.moved (t := { s with calls := s.calls.map fun k => { k with phase := .done }, aside := s.aside.map fun k => if k.phase == .started then { k with phase := .done } else k }) rfl rfl fun _ => rfl) jobs
    exact ⟨a.num, a.diff⟩
  | other calls aside dropped =>
    simp only [Approval.apply]
    refine ⟨fun k m => ?_, ?_⟩
    · simp only [List.mem_append] at m
      rcases m with m | m
      · have := h.num k (List.mem_filter.1 m).1; simp only; omega
      · have := (number_mem m).2.1; simp only; omega
    · rw [List.map_append, List.nodup_append]
      refine ⟨h.diff.sublist (List.filter_sublist.map _), number_nodup _ _, fun a ha b hb e => ?_⟩
      simp only [List.mem_map] at ha hb
      obtain ⟨x, hx, rfl⟩ := ha; obtain ⟨y, hy, rfl⟩ := hb
      have := h.num x (List.mem_filter.1 hx).1; have := (number_mem hy).1; omega

theorem Neat.recover {s : S} (h : Neat s) (jobs : Bool) : Neat (recover jobs s) := by
  unfold Approval.recover
  generalize (s.calls ++ s.aside).filter (·.phase == .started) = l
  induction l generalizing s with
  | nil => exact h
  | cons k l ih => simp only [List.foldl_cons]; exact ih (h.apply _ _)

theorem Neat.step {c : Code} {jobs : Bool} {w w' : World} (m : Neat w.mem) (k : Neat w.disk) {d : Do} (h : step c jobs w d = some w') : Neat w'.mem ∧ Neat w'.disk := by
  have a : ∀ e, Neat (Approval.apply jobs w.mem e) := m.apply jobs
  cases d with
  | run n now needs looks within =>
    simp only [Approval.step] at h
    split at h
    · cases h
    · split at h
      · cases h; exact ⟨a (.held n _), a (.held n _)⟩
      · split at h <;> cases h
        · exact ⟨m, k⟩
        · exact ⟨a (.started n), a (.started n)⟩
  | save => cases h; exact ⟨m, m⟩
  | crash => cases h; exact ⟨k.recover _, k⟩
  | answer n y => cases h; exact ⟨a (.answered n y), k⟩
  | finish n => cases h; exact ⟨a (.finished n), k⟩
  | fetch n => cases h; exact ⟨a (.fetched n), k⟩
  | halt j => cases h; exact ⟨a (.halted j), k⟩
  | other x y z => cases h; exact ⟨a (.other x y z), k⟩

theorem Neat.whole {c : Code} : ∀ (life : List (Bool × Do)) {w w' : World}, Neat w.mem → Neat w.disk → run c w life = some w' → Neat w'.mem
  | [], _, _, m, _, h => by simp [run] at h; exact h ▸ m
  | (jobs, d) :: ds, w, w', m, k, h => by
    simp only [run] at h
    cases e : Approval.step c jobs w d with
    | none => simp [e] at h
    | some v => simp [e] at h; obtain ⟨a, b⟩ := m.step k e; exact Neat.whole ds a b h

theorem Neat.same {s : S} (h : Neat s) {a b : Call} (ha : a ∈ s.calls) (hb : b ∈ s.calls) (e : a.n = b.n) : a = b := by
  have d := h.diff
  generalize s.calls = l at ha hb d
  induction l with
  | nil => cases ha
  | cons x l ih =>
    simp only [List.map_cons, List.nodup_cons, List.mem_map, not_exists, not_and] at d
    rcases List.mem_cons.1 ha with p | p <;> rcases List.mem_cons.1 hb with q | q
    · exact p.trans q.symm
    · exact absurd (p ▸ e.symm) (d.1 b q)
    · exact absurd (q ▸ e) (d.1 a p)
    · exact ih p q d.2

theorem held_waits (g : Good c asked yes runs s) (neat : Neat s) {n : Nat} {now : Int} {k : Call} (r : ready s n now = some (k, false)) (u : Int) :
    there (apply jobs s (.held n u)) n k.what u ∧ (apply jobs s (.held n u)).waits < s.waits := by
  obtain ⟨l, at_⟩ := ready_is r
  have kn := (is_iff.1 l).1
  have w : k.phase = .waiting := by rcases at_ with ⟨_, ⟨_, p⟩ | ⟨x, _⟩⟩ | ⟨_, _, p⟩ <;> first | exact p | cases x
  have mem : k ∈ s.calls ++ s.aside := by simp only [List.mem_append]; exact at_.elim (fun x => Or.inr x.1) (fun x => Or.inl x.1)
  simp only [apply]
  split
  · rename_i any
    have ka : k ∈ s.aside := by
      simp only [List.any_eq_true, Bool.and_eq_true, beq_iff_eq] at any
      obtain ⟨x, m, xn, xw⟩ := any
      have := g.same (by simp [m]) mem (is_iff.2 ⟨xn, by simp [xw]⟩) l
      exact this ▸ m
    refine ⟨⟨{ k with phase := .held u }, List.mem_map.2 ⟨k, ka, by simp [kn, w]⟩, kn, rfl, rfl⟩, ?_⟩
    have := count_map_lt (p := (·.phase == .waiting)) (f := fun a : Call => if a.n == n && a.phase == .waiting then { a with phase := .held u } else a)
      (fun a h => by revert h; dsimp only; split <;> simp_all) ka (by simp [w]) (by simp [kn, w])
    simp only [S.waits, List.countP_append]; omega
  · rename_i none
    have kc : k ∈ s.calls := by
      rcases at_ with ⟨m, _⟩ | ⟨m, _⟩
      · exact absurd (List.any_eq_true.2 ⟨k, m, by simp [kn, w]⟩) none
      · exact m
    split
    · rename_i f; exact absurd (List.find?_eq_none.1 f k kc) (by simp [kn])
    · rename_i x f
      have xm := List.mem_of_find?_eq_some f
      have xn : x.n = n := by have := List.find?_some f; simpa using this
      have e : x = k := neat.same xm kc (xn.trans kn.symm)
      subst e
      simp only [w, show (Phase.waiting == .done) = false from rfl, Bool.false_eq_true, if_false]
      split
      · refine ⟨there_jobs ⟨{ x with phase := .held u }, by simp, xn, rfl, rfl⟩ _, Nat.lt_of_le_of_lt (jobs_less _ _) ?_⟩
        have := count_erase (p := (·.n == n)) (q := (·.phase == .waiting)) f (by simp [w])
        simp only [S.waits, List.countP_append, List.countP_singleton]; simp; omega
      · refine ⟨there_collect ⟨{ x with phase := .held u }, by simp, xn, rfl, rfl⟩ _, Nat.lt_of_le_of_lt (collect_less _ _) ?_⟩
        have a := count_map_lt (p := (·.phase == .waiting)) (f := fun a : Call => if a.is n then { a with phase := .done } else a)
          (fun a h => by revert h; dsimp only; split <;> simp_all) xm (by simp [w]) (by simp [l])
        have b := count_map (p := (·.phase == .waiting)) (q := (·.phase == .waiting)) (f := fun a : Call => if a.is n then { a with phase := .done } else a)
          (fun a h => by revert h; dsimp only; split <;> simp_all) s.aside
        simp only [S.waits, put, List.countP_append, List.countP_singleton]; simp at a b ⊢; omega

theorem yes_counts (g : Good c asked yes runs s) {n : Nat} {x : Call} {u : Int} (xm : x ∈ s.aside) (xn : x.n = n) (xp : x.phase = .held u) (jobs : Bool)
    {t : Int} (early : t < u) : ∃ a, ready (apply jobs s (.answered n true)) n t = some (a, true) ∧ a.what = x.what := by
  have g := g.answered (jobs := jobs) n true
  have am : { x with phase := .allowed u } ∈ (apply jobs s (.answered n true)).aside := by
    have a : { x with phase := .allowed u } ∈ s.aside.map (hear n true) := List.mem_map.2 ⟨x, xm, by simp [hear, xp, xn]⟩
    simp only [apply, S.collect, S.for_jobs]
    split
    · exact List.mem_filter.2 ⟨List.mem_filter.2 ⟨a, by simp [gone]⟩, by simp [gone]⟩
    · exact List.mem_filter.2 ⟨a, by simp [gone]⟩
  generalize apply jobs s (.answered n true) = v at *
  unfold ready
  split
  · rename_i y f
    have p := List.find?_some f
    simp only [Bool.and_eq_true, beq_iff_eq, Bool.or_eq_true] at p
    have e := g.same (n := n) (a := y) (by simp [List.mem_of_find?_eq_some f]) (List.mem_append.2 (Or.inr am))
      (is_iff.2 ⟨p.1, fun d => by rcases p.2 with q | q <;> simp [d] at q⟩) (is_iff.2 ⟨xn, by simp⟩)
    subst e
    exact ⟨{ x with phase := .allowed u }, by simp [early], rfl⟩
  · rename_i f
    exact absurd (List.find?_eq_none.1 f _ am) (by simp [xn])

/-- **Asking gets somewhere.** In any life, when the program asks the owner about a call: it waits
for them, and doesn't ask about it again. There is one call less to see to, so asking ends. And if they say yes in time, exactly
that call may run. -/
theorem asking_gets_somewhere (c : Code) (life : List (Bool × Do)) {w w' : World} (h : run c {} life = some w)
    (jobs : Bool) {n : Nat} {now within : Int} {looks : Bool} {k : Call} (r : ready w.mem n now = some (k, false))
    (s : step c jobs w (.run n now true looks within) = some w') :
    w'.mem.waits < w.mem.waits ∧ (∀ t, ready w'.mem n t = none) ∧
    ∀ t, t < now + within → ∃ a, ready (apply jobs w'.mem (.answered n true)) n t = some (a, true) ∧ a.what = k.what := by
  have i := Inv.first.whole life h
  have neat : Neat w.mem := Neat.whole life ⟨by simp, by simp⟩ ⟨by simp, by simp⟩ h
  have i' := i.step _ s
  simp only [Approval.step, r, Bool.not_false, Bool.and_true, if_true, Option.some.injEq] at s
  subst s
  obtain ⟨⟨x, xm, xn, xw, xp⟩, less⟩ := held_waits (jobs := jobs) i.mem neat r (now + within)
  refine ⟨less, fun t => ?_, fun t early => ?_⟩
  · cases e : ready _ n t with
    | none => rfl
    | some p =>
      obtain ⟨l, at_⟩ := ready_is e
      have m : p.1 ∈ (apply jobs w.mem (.held n (now + within))).calls ++ (apply jobs w.mem (.held n (now + within))).aside := by
        simp only [List.mem_append]; exact at_.elim (fun x => Or.inr x.1) (fun x => Or.inl x.1)
      have := i'.mem.same m (List.mem_append.2 (Or.inr xm)) l (is_iff.2 ⟨xn, by simp [xp]⟩)
      rcases at_ with ⟨_, ⟨_, q⟩ | ⟨_, u, q, _⟩⟩ | ⟨_, _, q⟩ <;> · rw [this, xp] at q; cases q
  · obtain ⟨a, b, d⟩ := yes_counts i'.mem xm xn xp jobs early
    exact ⟨a, b, d.trans xw⟩

/-! ### It isn't asked again -/

/-- Every call of `t` is one of `s`, and doesn't wait for the program unless it did, or is `say`. -/
def From (s t : S) : Prop := t.numbered = s.numbered ∧
  ∀ k ∈ t.calls ++ t.aside, ∃ x ∈ s.calls ++ s.aside, x.n = k.n ∧ x.say = k.say ∧ (k.phase = .waiting → x.phase = .waiting ∨ k.say)

theorem From.self (s : S) : From s s := ⟨rfl, fun k m => ⟨k, m, rfl, rfl, Or.inl⟩⟩

theorem From.then {s t u : S} (a : From s t) (b : From t u) : From s u := by
  refine ⟨b.1.trans a.1, fun k m => ?_⟩
  obtain ⟨x, xm, xn, xs, xw⟩ := b.2 k m
  obtain ⟨y, ym, yn, ys, yw⟩ := a.2 x xm
  exact ⟨y, ym, yn.trans xn, ys.trans xs, fun w => (xw w).elim (fun w => (yw w).imp id fun z => xs ▸ z) Or.inr⟩

theorem From.less {s t : S} (n : t.numbered = s.numbered) (a : t.calls.Sublist s.calls) (b : t.aside.Sublist s.aside) : From s t :=
  ⟨n, fun k m => ⟨k, (a.append b).subset m, rfl, rfl, Or.inl⟩⟩

theorem From.of_jobs (s : S) (jobs : Bool) : From s (s.for_jobs jobs) := by
  unfold S.for_jobs; split
  · exact From.less rfl List.filter_sublist List.filter_sublist
  · exact From.self s

theorem From.collect (s : S) (jobs : Bool) : From s (s.collect jobs) := by
  refine (From.of_jobs s jobs).then (From.less rfl ?_ List.filter_sublist)
  unfold S.collect; simp only; split
  · exact List.nil_sublist _
  · exact List.Sublist.refl _

theorem From.moved (s : S) (f h : Call → Call) (a : ∀ e ∈ [f, h], ∀ k ∈ s.calls ++ s.aside, (e k).n = k.n ∧ (e k).say = k.say ∧ ((e k).phase = .waiting → k.phase = .waiting ∨ k.say)) :
    From s { s with calls := s.calls.map f, aside := s.aside.map h } := by
  refine ⟨rfl, fun k m => ?_⟩
  simp only [List.mem_append, List.mem_map] at m
  rcases m with ⟨x, xm, rfl⟩ | ⟨x, xm, rfl⟩
  · have xm : x ∈ s.calls ++ s.aside := by simp [xm]
    obtain ⟨p, q, r⟩ := a f (by simp) x xm; exact ⟨x, xm, p.symm, q.symm, fun w => q.symm ▸ r w⟩
  · have xm : x ∈ s.calls ++ s.aside := by simp [xm]
    obtain ⟨p, q, r⟩ := a h (by simp) x xm; exact ⟨x, xm, p.symm, q.symm, fun w => q.symm ▸ r w⟩

theorem From.of_put (s : S) (n : Nat) (p : Phase) (h : p = .waiting → ∀ k ∈ s.calls ++ s.aside, k.n = n → k.say) :
    From s { s with calls := put n p s.calls, aside := put n p s.aside } := by
  refine From.moved s _ _ fun e he k m => ?_
  have : e = fun c => if c.is n then { c with phase := p } else c := by simpa using he
  subst this; simp only; split
  · rename_i l; exact ⟨rfl, rfl, fun w => Or.inr (h w k m (is_iff.1 l).1)⟩
  · exact ⟨rfl, rfl, Or.inl⟩

/-- Of all events only new calls, and words that go out again, can make a call wait for the program. -/
theorem From.apply (s : S) (jobs : Bool) (e : Event) (o : ∀ calls aside dropped, e ≠ .other calls aside dropped)
    (h : ∀ n, e = .again n → ∀ k ∈ s.calls ++ s.aside, k.n = n → k.say) : From s (Approval.apply jobs s e) := by
  cases e with
  | other a b d => exact absurd rfl (o a b d)
  | started n => exact From.of_put s n _ (by simp)
  | again n => exact From.of_put s n _ fun _ => h n rfl
  | finished n => exact (From.of_put s n .done (by simp)).then (From.collect _ jobs)
  | fetched n =>
    simp only [Approval.apply]; split
    · exact (From.less (s := s) (t := { s with calls := s.calls.filter (·.n != n), aside := s.aside.filter (·.n != n) }) rfl List.filter_sublist List.filter_sublist).then (From.of_jobs _ jobs)
    · exact From.of_put s n _ (by simp)
  | answered n y =>
    refine From.then (t := { s with aside := s.aside.map (hear n y) }) ?_ (From.collect _ jobs)
    have := From.moved s id (hear n y) fun e he k _ => by
      simp only [List.mem_cons, List.not_mem_nil, or_false] at he
      rcases he with rfl | rfl
      · exact ⟨rfl, rfl, Or.inl⟩
      · unfold hear; split
        · split
          · cases y <;> exact ⟨rfl, rfl, by simp⟩
          · exact ⟨rfl, rfl, Or.inl⟩
        · exact ⟨rfl, rfl, Or.inl⟩
    simpa using this
  | halted job =>
    refine ((From.moved s (fun c => { c with phase := .done }) (fun c => if c.phase == .started then { c with phase := .done } else c) fun e he k _ => ?_).then
      (From.collect _ jobs)).then (From.less rfl (List.Sublist.refl _) List.filter_sublist)
    simp only [List.mem_cons, List.not_mem_nil, or_false] at he
    rcases he with rfl | rfl
    · simp
    · simp only; split <;> simp_all
  | held n u =>
    have kept : ∀ {c : Call} {a : List Call}, c ∈ s.calls → (∀ k ∈ a, ∃ x ∈ s.calls ++ s.aside, x.n = k.n ∧ x.say = k.say ∧ (k.phase = .waiting → x.phase = .waiting ∨ k.say)) →
        ∀ k ∈ a ++ [{ c with phase := .held u }], ∃ x ∈ s.calls ++ s.aside, x.n = k.n ∧ x.say = k.say ∧ (k.phase = .waiting → x.phase = .waiting ∨ k.say) := fun {c a} cm h k m => by
      simp only [List.mem_append, List.mem_singleton] at m
      rcases m with m | rfl
      · exact h k m
      · exact ⟨c, by simp [cm], rfl, rfl, by simp⟩
    simp only [Approval.apply]; split
    · have := From.moved s id (fun c => if c.n == n && c.phase == .waiting then { c with phase := .held u } else c) fun e he k _ => by
        simp only [List.mem_cons, List.not_mem_nil, or_false] at he
        rcases he with rfl | rfl
        · exact ⟨rfl, rfl, Or.inl⟩
        · simp only; split
          · exact ⟨rfl, rfl, by simp⟩
          · exact ⟨rfl, rfl, Or.inl⟩
      simpa using this
    · split
      · exact From.self s
      · rename_i c f
        have cm := List.mem_of_find?_eq_some f
        split
        · exact From.self s
        · split
          · refine From.then (t := { s with calls := s.calls.eraseP (·.n == n), aside := s.aside ++ [{ c with phase := .held u }] }) ⟨rfl, fun k m => ?_⟩ (From.of_jobs _ jobs)
            rcases List.mem_append.1 m with m | m
            · exact ⟨k, List.mem_append_left _ (List.eraseP_sublist.subset m), rfl, rfl, Or.inl⟩
            · exact kept cm (a := s.aside) (fun k m => ⟨k, List.mem_append_right _ m, rfl, rfl, Or.inl⟩) k m
          · refine From.then (t := { s with calls := put n .done s.calls, aside := put n .done s.aside ++ [{ c with phase := .held u }] }) ⟨rfl, fun k m => ?_⟩ (From.collect _ jobs)
            have b := (From.of_put s n .done (by simp)).2
            refine kept cm (a := put n .done s.calls ++ put n .done s.aside) b k (by simpa [List.append_assoc] using m)

/-- What was asked about before: such a call doesn't wait to be asked about again, unless it is `say`. -/
structure Past (asked : List Asked) (s : S) : Prop where
  num : ∀ k ∈ s.calls ++ s.aside, k.n ≤ s.numbered
  same : ∀ a ∈ s.calls ++ s.aside, ∀ b ∈ s.calls ++ s.aside, a.n = b.n → a.say = b.say
  past : ∀ a ∈ asked, a.n ≤ s.numbered ∧ ∀ k ∈ s.calls ++ s.aside, k.n = a.n → k.phase = .waiting → k.say

theorem Past.from {s t : S} (p : Past asked s) (f : From s t) : Past asked t := by
  refine ⟨fun k m => ?_, fun a am b bm e => ?_, fun a am => ⟨f.1 ▸ (p.past a am).1, fun k m e w => ?_⟩⟩
  · obtain ⟨x, xm, xn, _⟩ := f.2 k m; rw [f.1, ← xn]; exact p.num x xm
  · obtain ⟨x, xm, xn, xs, _⟩ := f.2 a am; obtain ⟨y, ym, yn, ys, _⟩ := f.2 b bm
    rw [← xs, ← ys]; exact p.same x xm y ym (by rw [xn, yn, e])
  · obtain ⟨x, xm, xn, xs, xw⟩ := f.2 k m
    exact (xw w).elim (fun w => xs ▸ (p.past a am).2 x xm (xn.trans e) w) id

theorem number_same : ∀ {ws : List Wish} {f : Nat} {a b : Call}, a ∈ number f ws → b ∈ number f ws → a.n = b.n → a = b
  | [], _, _, _, h, _, _ => by simp [number] at h
  | w :: ws, f, a, b, ha, hb, e => by
    simp only [number, List.mem_cons] at ha hb
    rcases ha with rfl | ha <;> rcases hb with rfl | hb
    · rfl
    · have := (number_mem hb).1; simp at e; omega
    · have := (number_mem ha).1; simp at e; omega
    · exact number_same ha hb e

theorem Past.other {s : S} (p : Past asked s) (jobs : Bool) (calls aside : List Wish) (dropped : List Nat) :
    Past asked (Approval.apply jobs s (.other calls aside dropped)) := by
  have old : ∀ k ∈ (Approval.apply jobs s (.other calls aside dropped)).calls ++ (Approval.apply jobs s (.other calls aside dropped)).aside,
      k ∈ s.calls ++ s.aside ∨ k ∈ number s.numbered calls ∨ k ∈ number (s.numbered + calls.length) aside := fun k m => by
    simp only [Approval.apply, List.mem_append, List.mem_filter] at m ⊢
    rcases m with (m | m) | (m | m)
    · exact Or.inl (Or.inl m.1)
    · exact Or.inr (Or.inl m)
    · exact Or.inl (Or.inr m.1)
    · exact Or.inr (Or.inr m)
  refine ⟨fun k m => ?_, fun a am b bm e => ?_, fun a am => ⟨?_, fun k m e w => ?_⟩⟩
  · simp only [Approval.apply]
    rcases old k m with m | m | m
    · have := p.num k m; omega
    · have := (number_mem m).2.1; omega
    · have := (number_mem m).2.1; omega
  · rcases old a am with x | x | x <;> rcases old b bm with y | y | y
    · exact p.same a x b y e
    · have := p.num a x; have := number_mem y; omega
    · have := p.num a x; have := number_mem y; omega
    · have := p.num b y; have := number_mem x; omega
    · rw [number_same x y e]
    · have := number_mem x; have := number_mem y; omega
    · have := p.num b y; have := number_mem x; omega
    · have := number_mem x; have := number_mem y; omega
    · rw [number_same x y e]
  · have := (p.past a am).1; simp only [Approval.apply]; omega
  · have := (p.past a am).1
    rcases old k m with m | m | m
    · exact (p.past a am).2 k m e w
    · have := (number_mem m).1; omega
    · have := (number_mem m).1; omega

theorem Past.apply {s : S} (p : Past asked s) (jobs : Bool) (e : Event) (h : ∀ n, e = .again n → ∀ k ∈ s.calls ++ s.aside, k.n = n → k.say) :
    Past asked (Approval.apply jobs s e) := by
  cases e with
  | other a b d => exact p.other jobs a b d
  | _ => exact p.from (From.apply s jobs _ (by simp) h)

theorem from_recover (jobs : Bool) (s : S) (same : ∀ a ∈ s.calls ++ s.aside, ∀ b ∈ s.calls ++ s.aside, a.n = b.n → a.say = b.say) : From s (recover jobs s) := by
  have go : ∀ (l : List Call) (t : S), From s t → (∀ k ∈ l, k ∈ s.calls ++ s.aside) →
      From s (l.foldl (fun t c => Approval.apply jobs t (if c.say then .again c.n else .finished c.n)) t) := fun l => by
    induction l with
    | nil => exact fun t f _ => f
    | cons c l ih =>
      intro t f m
      have one : From t (Approval.apply jobs t (if c.say then .again c.n else .finished c.n)) := by
        by_cases y : c.say
        · rw [if_pos y]
          refine From.apply t jobs _ (by simp) fun n e k km kn => ?_
          simp only [Event.again.injEq] at e
          obtain ⟨x, xm, xn, xs, _⟩ := f.2 k km
          rw [← xs, same x xm c (m c (by simp)) (by rw [xn, kn, e])]; exact y
        · rw [if_neg y]; exact From.apply t jobs _ (by simp) (by simp)
      exact ih _ (f.then one) fun k h => m k (by simp [h])
  exact go _ s (From.self s) fun k h => (List.mem_filter.1 h).1

/-- What was held waits for the owner, and nothing with its number waits for the program. -/
theorem nothing_else (g : Good c asked yes runs s) {n what : Nat} {u : Int} (t : there s n what u) : ∀ k ∈ s.calls ++ s.aside, k.n = n → k.phase ≠ .waiting := by
  obtain ⟨x, xm, xn, _, xp⟩ := t
  intro k m e w
  have := g.same m (List.mem_append.2 (Or.inr xm)) (is_iff.2 ⟨e, by simp [w]⟩) (is_iff.2 ⟨xn, by simp [xp]⟩)
  rw [this, xp] at w; cases w

theorem Past.step {w w' : World} (i : Inv c w) (neat : Neat w.mem) (m : Past w.asked w.mem) (d : Past w.asked w.disk) (x : Do) (h : step c jobs w x = some w') :
    Past w'.asked w'.mem ∧ Past w'.asked w'.disk := by
  have a : ∀ e, (∀ n, e ≠ .again n) → Past w.asked (Approval.apply jobs w.mem e) := fun e no => m.apply jobs e fun n q => absurd q (no n)
  cases x with
  | run n now needs looks within =>
    have i' := i.step _ h
    simp only [Approval.step] at h
    split at h
    · cases h
    · rename_i k al r
      split at h
      · rename_i q; simp only [Bool.and_eq_true, Bool.not_eq_true'] at q
        have p := a (.held n (now + within)) (by simp)
        cases h
        rw [q.2] at r
        have t := (held_waits (jobs := jobs) i.mem neat r (now + within)).1
        have : Past (⟨n, k.what, now + within⟩ :: w.asked) (Approval.apply jobs w.mem (.held n (now + within))) := by
          refine ⟨p.num, p.same, fun b bm => ?_⟩
          rcases List.mem_cons.1 bm with rfl | bm
          · refine ⟨?_, fun k km e wa => absurd wa (nothing_else i'.mem t k km e)⟩
            obtain ⟨y, ym, yn, _⟩ := t; exact yn ▸ i'.mem.num y (List.mem_append.2 (Or.inr ym))
          · exact p.past b bm
        exact ⟨this, this⟩
      · split at h <;> cases h
        · exact ⟨m, d⟩
        · exact ⟨a (.started n) (by simp), a (.started n) (by simp)⟩
  | save => cases h; exact ⟨m, m⟩
  | crash => cases h; exact ⟨d.from (from_recover jobs _ d.same), d⟩
  | answer n y => cases h; exact ⟨a (.answered n y) (by simp), d⟩
  | finish n => cases h; exact ⟨a (.finished n) (by simp), d⟩
  | fetch n => cases h; exact ⟨a (.fetched n) (by simp), d⟩
  | halt j => cases h; exact ⟨a (.halted j) (by simp), d⟩
  | other p q r => cases h; exact ⟨a (.other p q r) (by simp), d⟩

theorem Past.whole : ∀ (life : List (Bool × Do)) {w w' : World}, Inv c w → Neat w.mem → Neat w.disk → Past w.asked w.mem → Past w.asked w.disk → run c w life = some w' → Past w'.asked w'.mem
  | [], _, _, _, _, _, m, _, h => by simp [run] at h; exact h ▸ m
  | (jobs, x) :: ds, w, w', i, n, k, m, d, h => by
    simp only [run] at h
    cases e : Approval.step c jobs w x with
    | none => simp [e] at h
    | some v =>
      simp only [e, Option.bind_some] at h
      obtain ⟨a, b⟩ := Past.step i n m d x e
      obtain ⟨n', k'⟩ := n.step k e
      exact Past.whole ds (i.step x e) n' k' a b h

/-- **The owner isn't asked twice about one call.** In any life, however long and with crashes anywhere, when a call without a yes
is there to run and they were asked about it before, then it is `say`, which goes out again if a crash came in between. -/
theorem asked_once (c : Code) (life : List (Bool × Do)) {w : World} (h : run c {} life = some w) {n : Nat} {now : Int} {k : Call}
    (r : ready w.mem n now = some (k, false)) {a : Asked} (was : a ∈ w.asked) (e : a.n = n) : k.say := by
  have none : Past [] {} := ⟨by simp, by simp, by simp⟩
  have p : Past w.asked w.mem := Past.whole life Inv.first ⟨by simp, by simp⟩ ⟨by simp, by simp⟩ none none h
  obtain ⟨l, at_⟩ := ready_is r
  have m : k ∈ w.mem.calls ++ w.mem.aside := by simp only [List.mem_append]; exact at_.elim (fun x => Or.inr x.1) (fun x => Or.inl x.1)
  have wa : k.phase = .waiting := by rcases at_ with ⟨_, ⟨_, q⟩ | ⟨x, _⟩⟩ | ⟨_, _, q⟩ <;> first | exact q | cases x
  exact (p.past a was).2 k m ((is_iff.1 l).1.trans e.symm) wa

/-! ### It waits until it is settled -/

/-- What can end a question: an answer to it, that its time is up or it was seen to otherwise, that its own job is stopped, or
that it is dropped. -/
def settles (x : Call) : Do → Bool
  | .answer n _ | .finish n | .fetch n => n == x.n
  | .halt job => job != 0 && x.job == job
  | .other _ _ dropped => dropped.contains x.n
  | _ => false

theorem in_jobs {s : S} {x : Call} {u : Int} (p : x.phase = .held u) (m : x ∈ s.aside) (jobs : Bool) : x ∈ (s.for_jobs jobs).aside := by
  unfold S.for_jobs; split
  · exact List.mem_filter.2 ⟨m, by simp [gone, p]⟩
  · exact m

theorem in_collect {s : S} {x : Call} {u : Int} (p : x.phase = .held u) (m : x ∈ s.aside) (jobs : Bool) : x ∈ (s.collect jobs).aside :=
  List.mem_filter.2 ⟨in_jobs p m jobs, by simp [gone, p]⟩

theorem in_put {l : List Call} {x : Call} (m : x ∈ l) {n : Nat} (p : Phase) (e : n ≠ x.n) : x ∈ put n p l :=
  List.mem_map.2 ⟨x, m, if_neg fun h => e (is_iff.1 h).1.symm⟩

theorem stays {s : S} {x : Call} {u : Int} (p : x.phase = .held u) (m : x ∈ s.aside) (jobs : Bool) (e : Event)
    (no : match e with
      | .started n | .again n | .fetched n | .finished n | .held n _ | .answered n _ => n ≠ x.n
      | .halted job => (job != 0 && x.job == job) = false
      | .other _ _ dropped => dropped.contains x.n = false) : x ∈ (apply jobs s e).aside := by
  cases e with
  | started n => exact in_put m _ no
  | again n => exact in_put m _ no
  | finished n => exact in_collect p (in_put m _ no) jobs
  | fetched n =>
    simp only [apply]; split
    · exact in_jobs p (List.mem_filter.2 ⟨m, by simp only [bne_iff_ne]; exact fun q => no q.symm⟩) jobs
    · exact in_put m _ no
  | answered n y => exact in_collect p (List.mem_map.2 ⟨x, m, by simp only [hear, p]; exact if_neg (by simpa using fun q => no q.symm)⟩) jobs
  | halted job =>
    refine List.mem_filter.2 ⟨in_collect p (List.mem_map.2 ⟨x, m, by simp [p]⟩) jobs, ?_⟩
    simp only at no
    cases a : job == 0 <;> cases b : x.job == job <;> simp_all
  | other a b d =>
    simp only at no
    exact List.mem_append_left _ (List.mem_filter.2 ⟨m, by rw [no]; rfl⟩)
  | held n v =>
    simp only [apply]; split
    · exact List.mem_map.2 ⟨x, m, by simp [p]⟩
    · split
      · exact m
      · split
        · exact m
        · split
          · exact in_jobs p (by simp [m]) jobs
          · exact in_collect p (List.mem_append_left _ (in_put m _ no)) jobs

theorem stays_recover {s : S} (g : Good c asked yes runs s) {x : Call} {u : Int} (p : x.phase = .held u) (m : x ∈ s.aside) (jobs : Bool) : x ∈ (recover jobs s).aside := by
  have others : ∀ k ∈ (s.calls ++ s.aside).filter (·.phase == .started), k.n ≠ x.n := fun k h e => by
    simp only [List.mem_filter, beq_iff_eq] at h
    have := g.same h.1 (List.mem_append.2 (Or.inr m)) (is_iff.2 ⟨e, by simp [h.2]⟩) (is_iff.2 ⟨rfl, by simp [p]⟩)
    rw [this, p] at h; cases h.2
  unfold recover
  generalize (s.calls ++ s.aside).filter (·.phase == .started) = l at others
  clear g
  induction l generalizing s with
  | nil => exact m
  | cons k l ih =>
    simp only [List.foldl_cons]
    refine ih (stays p m jobs _ ?_) fun k h => others k (by simp [h])
    cases k.say <;> exact others k (by simp)

theorem stays_step {w w' : World} (i : Inv c w) {x : Call} {u : Int} (p : x.phase = .held u) (m : x ∈ w.mem.aside) (d : x ∈ w.disk.aside)
    {e : Do} (no : settles x e = false) (h : step c jobs w e = some w') : x ∈ w'.mem.aside ∧ x ∈ w'.disk.aside := by
  cases e with
  | run n now needs looks within =>
    simp only [step] at h
    split at h
    · cases h
    · rename_i k al r
      obtain ⟨l, at_⟩ := ready_is r
      have other : n ≠ x.n := fun e => by
        have km : k ∈ w.mem.calls ++ w.mem.aside := by simp only [List.mem_append]; exact at_.elim (fun x => Or.inr x.1) (fun x => Or.inl x.1)
        have := i.mem.same km (List.mem_append.2 (Or.inr m)) l (is_iff.2 ⟨e.symm, by simp [p]⟩)
        subst this
        rcases at_ with ⟨_, ⟨_, q⟩ | ⟨_, v, q, _⟩⟩ | ⟨_, _, q⟩ <;> · rw [p] at q; cases q
      split at h
      · cases h; exact ⟨stays p m jobs (.held n _) other, stays p m jobs (.held n _) other⟩
      · split at h <;> cases h
        · exact ⟨m, d⟩
        · exact ⟨stays p m jobs (.started n) other, stays p m jobs (.started n) other⟩
  | save => cases h; exact ⟨m, m⟩
  | crash => cases h; exact ⟨stays_recover i.disk p d jobs, d⟩
  | answer n y => cases h; exact ⟨stays p m jobs (.answered n y) (by simpa [settles] using no), d⟩
  | finish n => cases h; exact ⟨stays p m jobs (.finished n) (by simpa [settles] using no), d⟩
  | fetch n => cases h; exact ⟨stays p m jobs (.fetched n) (by simpa [settles] using no), d⟩
  | halt j => cases h; exact ⟨stays p m jobs (.halted j) no, d⟩
  | other a b e => cases h; exact ⟨stays p m jobs (.other a b e) no, d⟩

theorem stays_whole : ∀ (more : List (Bool × Do)) {w w' : World}, Inv c w → ∀ {x : Call} {u : Int}, x.phase = .held u → x ∈ w.mem.aside → x ∈ w.disk.aside →
    (∀ e ∈ more, settles x e.2 = false) → run c w more = some w' → x ∈ w'.mem.aside
  | [], _, _, _, _, _, _, m, _, _, h => by simp [run] at h; exact h ▸ m
  | (jobs, e) :: es, w, w', i, x, u, p, m, d, no, h => by
    simp only [run] at h
    cases q : step c jobs w e with
    | none => simp [q] at h
    | some v =>
      simp only [q, Option.bind_some] at h
      obtain ⟨a, b⟩ := stays_step i p m d (no (jobs, e) (by simp)) q
      exact stays_whole es (i.step e q) p a b (fun e m => no e (by simp [m])) h

/-- **A question waits.** Once the owner was asked about a call, whatever happens then, crashes too, but what settles that very
question: a yes before it lapses makes exactly that call ready. -/
theorem a_yes_counts (c : Code) (life more : List (Bool × Do)) {w w' v : World} (h : run c {} life = some w)
    {jobs : Bool} {n : Nat} {now within : Int} {looks : Bool} {k : Call} (r : ready w.mem n now = some (k, false))
    (s : step c jobs w (.run n now true looks within) = some w') (h' : run c w' more = some v)
    (no : ∀ x, x ∈ w'.mem.aside → x.n = n → ∀ e ∈ more, settles x e.2 = false) (jobs' : Bool) {t : Int} (early : t < now + within) :
    ∃ a, ready (apply jobs' v.mem (.answered n true)) n t = some (a, true) ∧ a.what = k.what := by
  have i := Inv.first.whole life h
  have neat : Neat w.mem := Neat.whole life ⟨by simp, by simp⟩ ⟨by simp, by simp⟩ h
  have i' := i.step _ s
  simp only [step, r, Bool.not_false, Bool.and_true, if_true, Option.some.injEq] at s
  subst s
  obtain ⟨⟨x, xm, xn, xw, xp⟩, _⟩ := held_waits (jobs := jobs) i.mem neat r (now + within)
  have m := stays_whole more i' xp xm xm (no x xm xn) h'
  obtain ⟨a, b, d⟩ := yes_counts (i'.whole more h').mem m xn xp jobs' early
  exact ⟨a, b, d.trans xw⟩

end Harness.Approval
