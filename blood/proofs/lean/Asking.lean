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

/-- **A question is asked once, and a yes to it counts.** In any life, when the program asks the owner about a call: it waits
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
  · generalize apply jobs w.mem (.held n (now + within)) = m at *
    have g := i'.mem.answered (jobs := jobs) n true
    have am : { x with phase := .allowed (now + within) } ∈ (apply jobs m (.answered n true)).aside := by
      have a : { x with phase := .allowed (now + within) } ∈ m.aside.map (hear n true) := List.mem_map.2 ⟨x, xm, by simp [hear, xp, xn]⟩
      simp only [apply, S.collect, S.for_jobs]
      split
      · exact List.mem_filter.2 ⟨List.mem_filter.2 ⟨a, by simp [gone]⟩, by simp [gone]⟩
      · exact List.mem_filter.2 ⟨a, by simp [gone]⟩
    generalize apply jobs m (.answered n true) = v at *
    unfold ready
    split
    · rename_i y f
      have p := List.find?_some f
      simp only [Bool.and_eq_true, beq_iff_eq, Bool.or_eq_true] at p
      have e := g.same (n := n) (a := y) (by simp [List.mem_of_find?_eq_some f]) (List.mem_append.2 (Or.inr am))
        (is_iff.2 ⟨p.1, fun d => by rcases p.2 with q | q <;> simp [d] at q⟩) (is_iff.2 ⟨xn, by simp⟩)
      subst e
      exact ⟨{ x with phase := .allowed (now + within) }, by simp [early], xw⟩
    · rename_i f
      exact absurd (List.find?_eq_none.1 f _ am) (by simp [xn])

end Harness.Approval
