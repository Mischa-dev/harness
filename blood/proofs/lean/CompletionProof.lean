/-
What `verified` means, and that a turn comes to its end. For any number of checks, turns, crashes and changes of mind.
-/
import Completion
namespace Harness.Completion

/-! ### The verdict -/

theorem also_verified {a : Verdict} {o : Outcome} : a.also o = .verified ↔ a = .verified ∧ o = .passed := by
  cases a <;> cases o <;> decide

theorem fold_verified (s : Nat) : ∀ (ws : List Want) (a : Verdict),
    ws.foldl (fun all w => if w.must then Verdict.also all (w.known s) else all) a = .verified ↔ a = .verified ∧ ∀ w ∈ ws, w.must → w.known s = .passed
  | [], a => by simp
  | w :: ws, a => by
    rw [List.foldl_cons, fold_verified s ws]
    by_cases m : w.must
    · simp only [m, if_true, also_verified, List.mem_cons, forall_eq_or_imp, forall_const, and_assoc]
    · simp [m]

/-- It says `verified` exactly when there is something to hold, the rules are those of now, and all of it passed on this work. -/
theorem verdict_verified (g : Goal) (subject policy : Nat) :
    g.verdict subject policy = .verified ↔
      (∃ w ∈ g.wants, w.must) ∧ subject ≠ 0 ∧ policy = g.policy ∧ ∀ w ∈ g.wants, w.must → w.known subject = .passed := by
  unfold Goal.verdict
  by_cases a : g.wants.any (·.must)
  · have a' : ∃ w ∈ g.wants, w.must := by simpa using a
    simp only [a, Bool.not_true, Bool.false_eq_true, if_false, a', true_and]
    split
    · simp [*]
    · split
      · simp [*]
      · rw [fold_verified]; simp_all
  · have a' : ¬ ∃ w ∈ g.wants, w.must := by simpa using a
    simp [a, a']

/-! ### What is known is what was found -/

structure Backed (g : Goal) (seen : List Seen) (bad : List (Nat × Nat × Nat)) (w : Want) : Prop where
  passed : w.outcome = .passed → ∃ f ∈ seen, f.era = g.era ∧ f.name = w.name ∧ f.mark = w.mark ∧ f.subject = w.subject ∧ f.outcome = .passed
  failed : ∀ s, (w.name, w.mark, s) ∈ bad → s ∈ w.failed ∨ mostFailed ≤ w.failed.length
  full : mostFailed ≤ w.failed.length → w.outcome ≠ .passed ∧ w.outcome ≠ .waits

theorem known_passed {g : Goal} {seen : List Seen} {bad : List (Nat × Nat × Nat)} {w : Want} (b : Backed g seen bad w) {s : Nat} (k : w.known s = .passed) :
    (∃ f ∈ seen, f.era = g.era ∧ f.name = w.name ∧ f.mark = w.mark ∧ f.subject = s ∧ f.outcome = .passed) ∧ (w.name, w.mark, s) ∉ bad := by
  unfold Want.known at k
  split at k
  · cases k
  · rename_i nf
    split at k
    · rename_i e; subst e
      refine ⟨b.passed k, fun h => ?_⟩
      rcases b.failed _ h with h | h
      · exact nf (by simpa using h)
      · exact (b.full h).1 k
    · cases k

/-! ### One event at a time -/

theorem carry_same (old : List Want) (w : Want) : (w.carry old).name = w.name ∧ (w.carry old).mark = w.mark
    ∧ (w.carry old).outcome = w.outcome ∧ (w.carry old).subject = w.subject := by
  unfold Want.carry
  induction old generalizing w with
  | nil => exact ⟨rfl, rfl, rfl, rfl⟩
  | cons x xs ih =>
    rw [List.foldl_cons]
    split
    · exact ih _
    · exact ih _

/-- What it takes over is the list of one of the old ones, if there is one that is the same. -/
theorem carry_failed (old : List Want) (w : Want) (h : ∃ x ∈ old, x.name = w.name ∧ x.mark = w.mark) :
    ∃ x ∈ old, x.name = w.name ∧ x.mark = w.mark ∧ (w.carry old).failed = x.failed := by
  unfold Want.carry
  induction old generalizing w with
  | nil => simp at h
  | cons x xs ih =>
    rw [List.foldl_cons]
    by_cases later : ∃ y ∈ xs, y.name = w.name ∧ y.mark = w.mark
    · split
      · obtain ⟨y, m, a, b, c⟩ := ih { w with failed := x.failed } later
        exact ⟨y, List.mem_cons_of_mem _ m, a, b, c⟩
      · obtain ⟨y, m, a, b, c⟩ := ih w later
        exact ⟨y, List.mem_cons_of_mem _ m, a, b, c⟩
    · obtain ⟨y, m, a, b⟩ := h
      rcases List.mem_cons.1 m with rfl | m
      · refine ⟨y, List.mem_cons_self, a, b, ?_⟩
        rw [if_pos ⟨a, b⟩]
        have none : ∀ (l : List Want) (v : Want), (∀ z ∈ l, ¬ (z.name = v.name ∧ z.mark = v.mark)) →
            (l.foldl (fun w x => if x.name = w.name ∧ x.mark = w.mark then { w with failed := x.failed } else w) v) = v := by
          intro l; induction l with
          | nil => intros; rfl
          | cons z l ih' => intro v hz; rw [List.foldl_cons, if_neg (hz z (by simp))]; exact ih' v fun u hu => hz u (by simp [hu])
        rw [none xs]
        intro z hz e; exact later ⟨z, hz, e⟩
      · exact absurd ⟨y, m, a, b⟩ later

theorem carry_none (old : List Want) (w : Want) (h : ¬ ∃ x ∈ old, x.name = w.name ∧ x.mark = w.mark) : w.carry old = w := by
  unfold Want.carry
  induction old with
  | nil => rfl
  | cons x xs ih =>
    rw [List.foldl_cons, if_neg fun e => h ⟨x, by simp, e⟩]
    exact ih fun ⟨y, m, e⟩ => h ⟨y, by simp [m], e⟩

theorem judged_same (c s : Nat) (y : Bool) (w : Want) : (w.judged c s y).name = w.name ∧ (w.judged c s y).mark = w.mark ∧ (w.judged c s y).must = w.must := by
  unfold Want.judged; split <;> exact ⟨rfl, rfl, rfl⟩

theorem checked_same (f : Found) (w : Want) : (w.checked f).name = w.name ∧ (w.checked f).mark = w.mark ∧ (w.checked f).must = w.must := by
  unfold Want.checked; split <;> exact ⟨rfl, rfl, rfl⟩

/-- More has been found, and none of it is a failure of this one. -/
theorem Backed.more {g g' : Goal} {seen seen' : List Seen} {bad bad' : List (Nat × Nat × Nat)} {w : Want} (b : Backed g seen bad w)
    (e : g'.era = g.era) (s : ∀ f ∈ seen, f ∈ seen') (h : ∀ x, (w.name, w.mark, x) ∈ bad' → (w.name, w.mark, x) ∈ bad) : Backed g' seen' bad' w :=
  ⟨fun p => by obtain ⟨f, m, k⟩ := b.passed p; exact ⟨f, s f m, by rw [e]; exact k⟩, fun x m => b.failed x (h x m), b.full⟩

theorem Backed.checked {g : Goal} {seen : List Seen} {bad : List (Nat × Nat × Nat)} {w : Want} (b : Backed g seen bad w) (f : Found) :
    Backed { g with wants := g.wants.map (Want.checked f) } ({ f with era := g.era } :: seen)
      ((([({ f with era := g.era } : Seen)] : List Seen).filter fun f => f.outcome = .failed).map (fun f => (f.name, f.mark, f.subject)) ++ bad) (w.checked f) := by
  unfold Want.checked
  split
  · rename_i no
    refine ⟨fun p => ?_, fun s m => ?_, b.full⟩
    · obtain ⟨x, m, k⟩ := b.passed p; exact ⟨x, List.mem_cons_of_mem _ m, k⟩
    · rcases List.mem_append.1 m with m | m
      · by_cases x : f.outcome = .failed
        · simp only [List.filter_cons, x, decide_true, if_true, List.filter_nil, List.map_cons, List.map_nil, List.mem_singleton, Prod.mk.injEq] at m
          rcases no with n | n | n
          · exact absurd m.1 n
          · exact absurd m.2.1 n
          · exact Or.inr n
        · simp [x] at m
      · exact b.failed s m
  · rename_i yes
    simp only [not_or, Decidable.not_not, Nat.not_le] at yes
    obtain ⟨a, c, lt⟩ := yes
    refine ⟨fun p => ⟨_, List.mem_cons_self, rfl, a.symm, c.symm, rfl, p⟩, fun s m => ?_, fun full => ?_⟩
    · rcases List.mem_append.1 m with m | m
      · by_cases x : f.outcome = .failed
        · simp only [List.filter_cons, x, decide_true, if_true, List.filter_nil, List.map_cons, List.map_nil, List.mem_singleton, Prod.mk.injEq] at m
          left; simp only [x, true_and]
          split
          · simp [m.2.2]
          · rename_i h; simp only [Decidable.not_not] at h; rw [m.2.2]; simpa using h
        · simp [x] at m
      · rcases b.failed s m with h | h
        · left; simp only; split <;> simp [h]
        · omega
    · by_cases x : f.outcome = .failed
      · simp [x]
      · simp only [x, false_and, if_false] at full; omega

/-- Two with the same name and mark are always found to be the same. -/
def Twins (ws : List Want) : Prop := ∀ x ∈ ws, ∀ y ∈ ws, x.name = y.name → x.mark = y.mark →
  x.outcome = y.outcome ∧ x.subject = y.subject ∧ x.failed = y.failed

theorem Twins.map {ws : List Want} (t : Twins ws) (f : Want → Want) (n : ∀ w, (f w).name = w.name ∧ (f w).mark = w.mark)
    (h : ∀ x y : Want, x.name = y.name → x.mark = y.mark → x.outcome = y.outcome ∧ x.subject = y.subject ∧ x.failed = y.failed →
      (f x).outcome = (f y).outcome ∧ (f x).subject = (f y).subject ∧ (f x).failed = (f y).failed) : Twins (ws.map f) := by
  intro x hx y hy a b
  simp only [List.mem_map] at hx hy
  obtain ⟨x, hx, rfl⟩ := hx; obtain ⟨y, hy, rfl⟩ := hy
  rw [(n x).1, (n y).1] at a; rw [(n x).2, (n y).2] at b
  exact h x y a b (t x hx y hy a b)

theorem Twins.checked {ws : List Want} (t : Twins ws) (f : Found) : Twins (ws.map (Want.checked f)) :=
  t.map _ (fun w => ⟨(checked_same f w).1, (checked_same f w).2.1⟩) fun x y a b e => by
    unfold Want.checked; rw [a, b, e.2.2]; split
    · exact ⟨e.1, e.2.1, e.2.2⟩
    · exact ⟨rfl, rfl, rfl⟩

theorem asks_same {x y : Want} (c s : Nat) (a : x.name = y.name) (e : x.outcome = y.outcome ∧ x.subject = y.subject ∧ x.failed = y.failed) :
    x.asks c s = y.asks c s := by unfold Want.asks Want.known; rw [a, e.1, e.2.1, e.2.2]

theorem Twins.judged {ws : List Want} (t : Twins ws) (c s : Nat) (y : Bool) : Twins (ws.map (Want.judged c s y)) :=
  t.map _ (fun w => ⟨(judged_same c s y w).1, (judged_same c s y w).2.1⟩) fun x z a _ e => by
    unfold Want.judged; rw [asks_same c s a e]; split
    · exact ⟨rfl, e.2.1, by simp only [e.2.2]⟩
    · exact e

theorem fresh_twins {ws : List Want} (h : ∀ x ∈ ws, x = { name := x.name, mark := x.mark, must := x.must }) : Twins ws := by
  intro x hx y hy _ _; rw [h x hx, h y hy]; exact ⟨rfl, rfl, rfl⟩

theorem carry_twin (old : List Want) (x y : Want) (a : x.name = y.name) (b : x.mark = y.mark)
    (e : x.outcome = y.outcome ∧ x.subject = y.subject ∧ x.failed = y.failed) :
    (x.carry old).outcome = (y.carry old).outcome ∧ (x.carry old).subject = (y.carry old).subject ∧ (x.carry old).failed = (y.carry old).failed := by
  unfold Want.carry
  induction old generalizing x y with
  | nil => exact e
  | cons z zs ih =>
    rw [List.foldl_cons, List.foldl_cons]
    by_cases q : z.name = y.name ∧ z.mark = y.mark
    · rw [if_pos q, if_pos (a ▸ b ▸ q)]; exact ih _ _ a b ⟨e.1, e.2.1, rfl⟩
    · rw [if_neg q, if_neg (a ▸ b ▸ q)]; exact ih _ _ a b e

theorem Backed.judged {g : Goal} {seen : List Seen} {bad : List (Nat × Nat × Nat)} {w : Want} (t : Twins g.wants) (m : w ∈ g.wants)
    (b : Backed g seen bad w) (c : Nat) (y again : Bool) :
    let n := (g.wants.filter (Want.asks c g.subject)).map fun w : Want =>
        ({ name := w.name, mark := w.mark, subject := g.subject, outcome := if y then .passed else .failed, era := g.era, owner := true } : Seen)
    Backed { g with wants := g.wants.map (Want.judged c g.subject y), again } (n ++ seen)
      ((n.filter fun f => f.outcome = .failed).map (fun f => (f.name, f.mark, f.subject)) ++ bad) (w.judged c g.subject y) := by
  intro n
  have nb : ∀ s, (w.name, w.mark, s) ∈ (n.filter fun f => f.outcome = .failed).map (fun f => (f.name, f.mark, f.subject)) → s = g.subject ∧ y = false ∧ w.asks c g.subject := by
    intro s h
    simp only [n, List.mem_map, List.mem_filter, decide_eq_true_eq] at h
    obtain ⟨f, ⟨⟨x, ⟨hx, xa⟩, rfl⟩, o⟩, e⟩ := h
    simp only [Prod.mk.injEq] at e
    refine ⟨e.2.2.symm, ?_, by rw [← asks_same c g.subject e.1 (t x hx w m e.1 e.2.1)]; exact xa⟩
    cases y <;> simp_all
  by_cases a : w.asks c g.subject
  · have j : w.judged c g.subject y = { w with outcome := if y then .passed else .failed, failed := if y then w.failed else w.failed ++ [g.subject] } := by
      unfold Want.judged; rw [if_pos a]
    rw [j]
    have k : w.known g.subject = .waits := by unfold Want.asks at a; simp at a; exact a.2
    have ws : w.subject = g.subject ∧ w.outcome = .waits := by
      unfold Want.known at k; split at k
      · cases k
      · split at k
        · exact ⟨by assumption, k⟩
        · cases k
    have lt : w.failed.length < mostFailed := by
      rcases Nat.lt_or_ge w.failed.length mostFailed with h | h
      · exact h
      · exact absurd ws.2 (b.full h).2
    refine ⟨fun p => ?_, fun s h => ?_, fun full => ?_⟩
    · cases y
      · simp at p
      · exact ⟨_, List.mem_append_left _ (List.mem_map.2 ⟨w, List.mem_filter.2 ⟨m, a⟩, rfl⟩), rfl, rfl, rfl, ws.1.symm, by simp⟩
    · rcases List.mem_append.1 h with h | h
      · obtain ⟨e, y', _⟩ := nb s h; left; simp [y', e]
      · rcases b.failed s h with h | h
        · left; simp only; split <;> simp [h]
        · omega
    · cases y
      · simp
      · simp only [if_true] at full; omega
  · have j : w.judged c g.subject y = w := by unfold Want.judged; rw [if_neg a]
    rw [j]
    refine ⟨fun p => ?_, fun s h => ?_, b.full⟩
    · obtain ⟨x, hx, k⟩ := b.passed p; exact ⟨x, List.mem_append_right _ hx, k⟩
    · rcases List.mem_append.1 h with h | h
      · exact absurd (nb s h).2.2 a
      · exact b.failed s h

/-! ### Any life -/

/-- What holds of a goal and of all that has happened. -/
structure Fine (g : Goal) (turn : Option Nat) (seen : List Seen) (bad : List (Nat × Nat × Nat)) : Prop where
  backed : ∀ x ∈ g.wants, Backed g seen bad x
  twins : Twins g.wants
  looks : g.looks ≤ mostLooks
  returns : g.returns ≤ mostReturns
  claims : g.claim.isSome → turn.isSome ∧ g.live

def Good (w : World) : Prop := ∀ g, w.s.goal = some g → Fine g w.s.turn w.seen w.bad

/-- Nothing changes but what no finding is about. -/
theorem Fine.same {g g' : Goal} {turn turn' : Option Nat} {seen : List Seen} {bad : List (Nat × Nat × Nat)} (h : Fine g turn seen bad)
    (e : g'.era = g.era) (ws : g'.wants = g.wants) (l : g'.looks ≤ mostLooks) (r : g'.returns ≤ mostReturns)
    (c : g'.claim.isSome → turn'.isSome ∧ g'.live) : Fine g' turn' seen bad :=
  ⟨fun x m => (h.backed x (ws ▸ m)).more e (fun _ => id) fun _ => id, ws ▸ h.twins, l, r, c⟩

theorem step_s (w : World) (e : Event) : (w.step e).s = (apply w.s e).1 := rfl
theorem step_seen (w : World) (e : Event) : (w.step e).seen = news w.s e ++ w.seen := rfl
theorem step_said (w : World) (e : Event) : (w.step e).said = (apply w.s e).2.toList ++ w.said := rfl
theorem step_bad (w : World) (e : Event) :
    (w.step e).bad = ((news w.s e).filter fun f => f.outcome = .failed).map (fun f => (f.name, f.mark, f.subject)) ++ kept w.s w.bad e := rfl

/-- The same for an event that finds nothing. -/
theorem Good.still {w : World} {e : Event} (n : news w.s e = []) (k : kept w.s w.bad e = w.bad)
    (h : ∀ g', (apply w.s e).1.goal = some g' → Fine g' (apply w.s e).1.turn w.seen w.bad) : Good (w.step e) := by
  intro g' eg
  have a : (w.step e).seen = w.seen := by rw [step_seen, n]; rfl
  have b : (w.step e).bad = w.bad := by rw [step_bad, n, k]; rfl
  rw [a, b]; exact h g' eg

theorem look_fine {g : Goal} {turn : Option Nat} {seen : List Seen} {bad : List (Nat × Nat × Nat)} (h : Fine g turn seen bad) (busy : Bool) (words subject policy : Nat)
    (_ : g.claim.isSome) {g' : Goal} (e : (g.look turn busy words subject policy).1.goal = some g') : Fine g' (g.look turn busy words subject policy).1.turn seen bad := by
  revert e
  unfold Goal.look
  dsimp only
  split <;> rename_i nx <;> intro e <;> simp only [Option.some.injEq] at e <;> subst e
  · refine h.same rfl rfl ?_ h.returns h.claims
    unfold Verdict.next at nx
    split at nx
    · cases nx
    · split at nx
      · rename_i q; have := q.2.2; simp only; omega
      · split at nx <;> cases nx
  · refine h.same rfl rfl h.looks ?_ (by simp)
    unfold Verdict.next at nx
    split at nx
    · cases nx
    · split at nx
      · cases nx
      · split at nx
        · rename_i q; have := q.2.2; simp only; omega
        · cases nx
  · exact h.same rfl rfl h.looks h.returns (by simp)

theorem renew_fine {o : Goal} {turn : Option Nat} {seen : List Seen} {bad : List (Nat × Nat × Nat)} (h : Fine o turn seen bad) (wants : List Want)
    (fr : ∀ x ∈ wants, x = { name := x.name, mark := x.mark, must := x.must }) (now : Bool) {bad' : List (Nat × Nat × Nat)}
    (k : ∀ n m s, (n, m, s) ∈ bad' → (now || o.goes_on) ∧ (n, m, s) ∈ bad ∧ ∃ x ∈ o.wants, x.name = n ∧ x.mark = m)
    (policy subject : Nat) (asked waits live : Bool) :
    Fine { o.renew now wants policy subject asked with waits, live } turn seen bad' := by
  have ws : (o.renew now wants policy subject asked).wants = if now || o.goes_on then wants.map (Want.carry o.wants) else wants := rfl
  refine ⟨fun x m => ?_, ?_, ?_, ?_, by simp [Goal.renew]⟩
  · simp only [ws] at m
    generalize (now || o.goes_on) = go at m k
    cases go
    · simp only [Bool.false_eq_true, if_false] at m
      have q := fr x m
      refine ⟨fun p => ?_, fun s b => ?_, fun full => ?_⟩
      · rw [q] at p; cases p
      · exact absurd (k _ _ _ b).1 (by simp)
      · rw [q] at full; simp [mostFailed] at full
    · simp only [if_true, List.mem_map] at m
      obtain ⟨y, hy, rfl⟩ := m
      have q := fr y hy
      have c := carry_same o.wants y
      have out : (y.carry o.wants).outcome = .opened := by rw [c.2.2.1, q]
      refine ⟨fun p => ?_, fun s b => ?_, fun _ => ?_⟩
      · rw [out] at p; cases p
      · rw [c.1, c.2.1] at b
        obtain ⟨_, b, ex⟩ := k _ _ _ b
        obtain ⟨x, hx, a1, a2, f⟩ := carry_failed o.wants y ex
        rw [f]; exact (h.backed x hx).failed s (by rw [a1, a2]; exact b)
      · rw [out]; simp
  · simp only [ws]
    generalize (now || o.goes_on) = go
    cases go
    · exact fresh_twins fr
    · exact (fresh_twins fr).map _ (fun w => ⟨(carry_same o.wants w).1, (carry_same o.wants w).2.1⟩) fun x y a b e => carry_twin o.wants x y a b e
  · show (if now then o.looks else 0) ≤ mostLooks; split; exact h.looks; exact Nat.zero_le _
  · show (if now then o.returns else 0) ≤ mostReturns; split; exact h.returns; exact Nat.zero_le _

theorem Good.step {w : World} (h : Good w) {e : Event} (f : fair w e) : Good (w.step e) := by
  cases e with
  | wants wants policy subject asked =>
    have fr : ∀ x ∈ wants, x = { name := x.name, mark := x.mark, must := x.must } := by simpa [fair] using f
    intro g' eg
    rw [step_s] at eg
    have t : (apply w.s (.wants wants policy subject asked)).1.turn = w.s.turn := rfl
    rw [step_seen, step_bad, step_s, t]
    simp only [news, List.filter_nil, List.map_nil, List.nil_append]
    cases go : w.s.goal with
    | none =>
      have fine : ∀ waits live, Fine { era := 1, first := 1, wants, policy, base := subject, asked, waits, live } w.s.turn w.seen [] := fun _ _ =>
        ⟨fun x m => ⟨fun p => (by rw [fr x m] at p; cases p), fun _ b => (by cases b), fun full => (by rw [fr x m] at full; simp [mostFailed] at full)⟩,
          fresh_twins fr, Nat.zero_le _, Nat.zero_le _, by simp⟩
      simp only [apply, go, Option.some.injEq] at eg
      simp only [kept, go]
      split at eg <;> subst eg <;> exact fine _ _
    | some o =>
      have ho := h o go
      simp only [apply, go, Option.some.injEq] at eg
      have k : ∀ n m s, (n, m, s) ∈ kept w.s w.bad (.wants wants policy subject asked) →
          (w.s.turn.isSome && o.live || o.goes_on) ∧ (n, m, s) ∈ w.bad ∧ ∃ x ∈ o.wants, x.name = n ∧ x.mark = m := by
        intro n m s b
        simp only [kept, go] at b
        split at b
        · rename_i q
          simp only [List.mem_filter, Bool.and_eq_true, List.any_eq_true, decide_eq_true_eq] at b
          exact ⟨q, b.1, b.2.1⟩
        · cases b
      have fine := fun waits live => renew_fine ho wants fr (w.s.turn.isSome && o.live) k policy subject asked waits live
      split at eg <;> subst eg
      · exact fine false true
      · exact fine _ _
  | required lines =>
    refine Good.still rfl rfl fun g' eg => ?_
    simp only [apply, Option.some.injEq] at eg; subst eg
    cases go : w.s.goal with
    | none => exact ⟨by simp, by intro x hx; simp at hx, by simp, by simp, by simp⟩
    | some g => exact (h g go).same rfl rfl (h g go).looks (h g go).returns (h g go).claims
  | checked era found =>
    intro g' eg
    rw [step_s] at eg
    have t : (apply w.s (.checked era found)).1.turn = w.s.turn := rfl
    rw [step_seen, step_bad, step_s, t]
    cases go : w.s.goal with
    | none => simp [apply, go] at eg
    | some g =>
      have hg := h g go
      simp only [apply, go, Option.map_some, Option.some.injEq] at eg
      by_cases q : era = g.era
      · subst q
        simp only [if_true] at eg; subst eg
        simp only [news, go, if_true, kept]
        refine ⟨fun x m => ?_, hg.twins.checked found, hg.looks, hg.returns, hg.claims⟩
        simp only [List.mem_map] at m; obtain ⟨y, hy, rfl⟩ := m
        exact (hg.backed y hy).checked found
      · simp only [q, if_false] at eg; subst eg
        simp only [news, go, q, if_false, kept]
        exact hg
  | judged check yes =>
    intro g' eg
    rw [step_s] at eg
    have t : (apply w.s (.judged check yes)).1.turn = w.s.turn := rfl
    rw [step_seen, step_bad, step_s, t]
    cases go : w.s.goal with
    | none => simp [apply, go] at eg
    | some g =>
      have hg := h g go
      simp only [apply, go, Option.map_some, Option.some.injEq] at eg; subst eg
      simp only [news, go, kept]
      refine ⟨fun x m => ?_, hg.twins.judged check g.subject yes, hg.looks, hg.returns, hg.claims⟩
      simp only [List.mem_map] at m; obtain ⟨y, hy, rfl⟩ := m
      exact (hg.backed y hy).judged hg.twins hy check yes _
  | accepted why =>
    refine Good.still rfl rfl fun g' eg => ?_
    cases go : w.s.goal with
    | none => simp [apply, go] at eg
    | some g =>
      have hg := h g go
      simp only [apply, go, Option.map_some, Option.some.injEq] at eg
      split at eg <;> subst eg
      · exact hg.same rfl rfl hg.looks hg.returns hg.claims
      · exact hg
  | looked subject policy =>
    refine Good.still rfl rfl fun g' eg => ?_
    cases go : w.s.goal with
    | none => simp [apply, go] at eg
    | some g =>
      have hg := h g go
      cases cl : g.claim with
      | some words =>
        simp only [apply, go, cl] at eg ⊢
        exact look_fine hg w.s.busy words subject policy (by simp [cl]) eg
      | none =>
        simp only [apply, go, cl] at eg ⊢
        split at eg <;> rename_i ag <;> simp only [ag, if_true, Bool.false_eq_true, if_false]
        · simp only [Option.some.injEq] at eg; subst eg
          exact hg.same rfl rfl hg.looks hg.returns (by simp)
        · simp only [go, Option.some.injEq] at eg; subst eg; exact hg
  | begins job =>
    refine Good.still rfl rfl fun g' eg => ?_
    cases go : w.s.goal with
    | none => simp [apply, go] at eg
    | some g =>
      have hg := h g go
      simp only [apply, go, Option.map_some, Option.some.injEq] at eg; subst eg
      refine hg.same rfl rfl hg.looks hg.returns fun c => ?_
      have := (hg.claims c).1; simp only [fair] at f; simp [Option.isNone_iff_eq_none.1 f] at this
  | finish words =>
    refine Good.still rfl rfl fun g' eg => ?_
    cases go : w.s.goal with
    | none => simp only [apply, go] at eg; cases tu : w.s.turn <;> simp [tu] at eg
    | some g =>
      have hg := h g go
      cases tu : w.s.turn with
      | none =>
        have c : ∀ {t : Option Nat}, g.claim.isSome → t.isSome ∧ g.live := fun c => by have := (hg.claims c).1; simp [tu] at this
        simp only [apply, go, tu, Option.some.injEq] at eg ⊢; subst eg; exact hg.same rfl rfl hg.looks hg.returns c
      | some j =>
        cases li : g.live
        · simp only [apply, go, tu, li, Bool.not_false, if_true, Option.some.injEq] at eg ⊢; subst eg
          exact hg.same rfl rfl hg.looks hg.returns fun c => absurd (hg.claims c).2 (by simp [li])
        · cases bu : w.s.busy
          · simp only [apply, go, tu, li, bu, Bool.not_true, Bool.false_eq_true, if_false, Option.some.injEq] at eg ⊢; subst eg
            exact hg.same rfl rfl hg.looks hg.returns fun _ => ⟨rfl, rfl⟩
          · simp only [apply, go, tu, li, bu, Bool.not_true, Bool.false_eq_true, if_false, if_true, Option.some.injEq] at eg ⊢; subst eg
            exact hg.same rfl rfl hg.looks hg.returns fun c => absurd f (by simp [fair, S.claims, go, tu, c])
  | ends =>
    refine Good.still rfl rfl fun g' eg => ?_
    have hg := h g' eg
    refine hg.same rfl rfl hg.looks hg.returns fun c => ?_
    have eg' : w.s.goal = some g' := eg
    simp [fair, S.claims, eg', (hg.claims c).1] at f; simp [f] at c
  | wakes job =>
    refine Good.still rfl rfl fun g' eg => ?_
    have hg := h g' eg
    exact hg.same rfl rfl hg.looks hg.returns fun c => ⟨rfl, (hg.claims c).2⟩
  | becomes job =>
    refine Good.still rfl rfl fun g' eg => ?_
    have hg := h g' eg
    refine hg.same rfl rfl hg.looks hg.returns fun c => ?_
    have := hg.claims c; simp only [apply, Option.isSome_map]; exact this
  | workers busy => exact Good.still rfl rfl fun g' eg => h g' eg
  | halted =>
    refine Good.still rfl rfl fun g' eg => ?_
    cases go : w.s.goal with
    | none => simp [apply, go] at eg
    | some g =>
      have hg := h g go
      simp only [apply, go, Option.map_some, Option.some.injEq] at eg; subst eg
      exact hg.same rfl rfl hg.looks hg.returns (by simp)
  | parted => intro g eg; cases eg
  | other => exact Good.still rfl rfl fun g' eg => h g' eg

/-! ### What was promised -/

theorem good_run : ∀ (es : List Event) {w v : World}, Good w → run w es = some v → Good v
  | [], w, v, h, r => by simp only [run, Option.some.injEq] at r; exact r ▸ h
  | e :: es, w, v, h, r => by
    simp only [run] at r
    split at r
    · exact good_run es (h.step (by assumption)) r
    · cases r

/-- "Not yet" is said when a turn ends while workers are at it, and nothing else is said then. -/
theorem not_yet {s : S} {e : Event} {l : Line} (h : (apply s e).2 = some l) (e' : ∀ subject policy, e ≠ .looked subject policy) :
    l.verdict = .opened ∧ s.busy ∧ ∃ words, e = .finish words := by
  cases e with
  | looked subject policy => exact absurd rfl (e' subject policy)
  | finish words =>
    simp only [apply] at h
    split at h
    · split at h
      · cases h
      · split at h
        · split at h
          · simp only [Option.some.injEq] at h; subst h; exact ⟨rfl, by assumption, _, rfl⟩
          · cases h
        · cases h
    · cases h
  | _ => simp [apply] at h

/-- **V-LOOKED.** Whatever the harness says of the work but "not yet", it says when somebody has just looked at it, about what they
saw, and it is the verdict on that. So nothing the agent does or says, and no yes of the owner's by itself, brings that line. -/
theorem only_looking_says {s : S} {e : Event} {l : Line} (h : (apply s e).2 = some l) (v : l.verdict ≠ .opened) :
    ∃ g subject policy, s.goal = some g ∧ e = .looked subject policy ∧ l.subject = subject ∧ l.verdict = g.verdict subject policy := by
  cases e with
  | looked subject policy =>
    cases go : s.goal with
    | none => simp [apply, go] at h
    | some g =>
      refine ⟨g, subject, policy, rfl, rfl, ?_⟩
      cases cl : g.claim with
      | some words =>
        simp only [apply, go, cl, Goal.look] at h
        split at h
        · cases h
        · cases h
        · dsimp only at h; split at h
          · cases h
          · simp only [Option.some.injEq] at h; subst h; exact ⟨rfl, rfl⟩
      | none =>
        simp only [apply, go, cl] at h
        split at h
        · simp only [Option.some.injEq] at h; subst h; exact ⟨rfl, rfl⟩
        · cases h
  | _ => exact absurd (not_yet h (by simp)).1 v

/-- **V-VERIFIED.** When it says `verified`, then there is something that has to hold, the rules are the ones that were written
down, and each of those things was found to pass in this turn, by a check of that name and mark, on exactly the work that was
just seen, and has not failed on it since it has had to hold. -/
theorem verified_means (life : List Event) {w : World} (r : run {} life = some w) {e : Event} {l : Line} (h : (apply w.s e).2 = some l) (v : l.verdict = .verified) :
    ∃ g, w.s.goal = some g ∧ e = .looked l.subject g.policy ∧ l.subject ≠ 0 ∧ (∃ x ∈ g.wants, x.must) ∧
      ∀ x ∈ g.wants, x.must →
        (∃ f ∈ w.seen, f.era = g.era ∧ f.name = x.name ∧ f.mark = x.mark ∧ f.subject = l.subject ∧ f.outcome = .passed) ∧ (x.name, x.mark, l.subject) ∉ w.bad := by
  obtain ⟨g, subject, policy, go, rfl, ls, lv⟩ := only_looking_says h (by simp [v])
  subst ls
  have good : Good w := good_run life (w := {}) (fun g eg => by cases eg) r
  rw [v] at lv
  obtain ⟨some, sub, pol, all⟩ := (verdict_verified g _ policy).1 lv.symm
  subst pol
  exact ⟨g, go, rfl, sub, some, fun x m must => known_passed ((good g go).backed x m) (all x m must)⟩

/-- Whether this has to hold as before after an event. It isn't so if there is other work now, or if it no longer has to hold. -/
def still (w : World) (name mark : Nat) : Event → Bool
  | .wants wants _ _ _ => match w.s.goal with
    | some o => w.s.same_work o && o.wants.any (fun x => x.name = name ∧ x.mark = mark) && wants.any fun x => x.name = name ∧ x.mark = mark
    | none => false
  | .parted => false
  | _ => true

def stillAll (w : World) (name mark : Nat) : List Event → Bool
  | [] => true
  | e :: es => still w name mark e && stillAll (w.step e) name mark es

theorem bad_stays {w : World} {n m s : Nat} (h : (n, m, s) ∈ w.bad) {e : Event} (k : still w n m e) : (n, m, s) ∈ (w.step e).bad := by
  rw [step_bad]
  refine List.mem_append_right _ ?_
  cases e with
  | wants wants _ _ _ =>
    simp only [still] at k
    simp only [kept]
    split at k
    · rename_i o go
      simp only [Bool.and_eq_true] at k
      simp only [go]
      rw [if_pos (by simp [k.1.1])]
      exact List.mem_filter.2 ⟨h, by simp only [Bool.and_eq_true]; exact ⟨k.1.2, k.2⟩⟩
    · cases k
  | parted => cases k
  | _ => exact h

/-- **V-FAILED.** Once a check has failed on some work, that work isn't called `verified` as long as the check has to hold,
however often it is tried again, whoever says what, and also if the owner asks for more in between. -/
theorem failure_stays (life more : List Event) {w v : World} (r : run {} life = some w) {g : Goal} (go : w.s.goal = some g) {f : Found} (bad : f.outcome = .failed)
    (r' : run (w.step (.checked g.era f)) more = some v) (k : stillAll (w.step (.checked g.era f)) f.name f.mark more)
    {g' : Goal} (go' : v.s.goal = some g') (has : ∃ x ∈ g'.wants, x.must ∧ x.name = f.name ∧ x.mark = f.mark) (policy : Nat) :
    g'.verdict f.subject policy ≠ .verified := by
  intro ver
  have good : Good v := by
    refine good_run more (Good.step (good_run life (w := {}) (fun g eg => by cases eg) r) rfl) r'
  obtain ⟨x, m, must, a, b⟩ := has
  have p := ((verdict_verified g' _ policy).1 ver).2.2.2 x m must
  refine (known_passed ((good g' go').backed x m) p).2 ?_
  rw [a, b]
  have first : (f.name, f.mark, f.subject) ∈ (w.step (.checked g.era f)).bad := by
    rw [step_bad]; refine List.mem_append_left _ ?_; simp [news, go, bad]
  have go_on : ∀ (es : List Event) (u : World), (f.name, f.mark, f.subject) ∈ u.bad → run u es = some v → stillAll u f.name f.mark es → (f.name, f.mark, f.subject) ∈ v.bad := by
    intro es
    induction es with
    | nil => intro u h r _; simp only [run, Option.some.injEq] at r; exact r ▸ h
    | cons e es ih =>
      intro u h r k
      simp only [run] at r
      simp only [stillAll, Bool.and_eq_true] at k
      split at r
      · exact ih _ (bad_stays h k.1) r k.2
      · cases r
  exact go_on more _ first r' k

/-- **V-ACCEPTED.** Taking the work as it is changes no finding, no verdict and nothing else but that it was taken. -/
theorem accepting_changes_nothing (s : S) (why : Nat) :
    (apply s (.accepted why)).2 = none ∧ (apply s (.accepted why)).1.turn = s.turn ∧
    (apply s (.accepted why)).1.goal.map (fun g => { g with accepted := none }) = s.goal.map (fun g => { g with accepted := none }) ∧
    ∀ g g', s.goal = some g → (apply s (.accepted why)).1.goal = some g' → g'.wants = g.wants ∧ g'.last = g.last ∧ ∀ subject policy, g'.verdict subject policy = g.verdict subject policy := by
  refine ⟨rfl, rfl, ?_, ?_⟩
  · cases go : s.goal with
    | none => simp [apply, go]
    | some g => simp only [apply, go, Option.map_some, Option.some.injEq]; split <;> rfl
  · intro g g' go eg
    simp only [apply, go, Option.map_some, Option.some.injEq] at eg
    split at eg <;> subst eg <;> exact ⟨rfl, rfl, fun _ _ => rfl⟩

/-- **V-WORDS.** Whatever words a turn ends with: they are kept for whoever looks, and make no difference to anything else. -/
theorem words_change_nothing (s : S) (a b : Nat) :
    (apply s (.finish a)).2.map (fun l => (l.verdict, l.subject)) = (apply s (.finish b)).2.map (fun l => (l.verdict, l.subject)) ∧
    (apply s (.finish a)).1.turn = (apply s (.finish b)).1.turn ∧
    (apply s (.finish a)).1.goal.map (fun g => { g with claim := g.claim.map fun _ => 0 }) = (apply s (.finish b)).1.goal.map (fun g => { g with claim := g.claim.map fun _ => 0 }) ∧
    ∀ (g : Goal) turn busy subject policy, (g.look turn busy a subject policy).1 = (g.look turn busy b subject policy).1 ∧
      (g.look turn busy a subject policy).2.map (fun l => (l.verdict, l.subject)) = (g.look turn busy b subject policy).2.map (fun l => (l.verdict, l.subject)) := by
  refine ⟨?_, ?_, ?_, fun g turn busy subject policy => ?_⟩
  · simp only [apply]; split
    · split
      · rfl
      · split
        · split <;> rfl
        · rfl
    · rfl
  · simp only [apply]; split
    · split
      · rfl
      · split <;> rfl
    · rfl
  · simp only [apply]; split
    · split
      · rfl
      · split <;> rfl
    · rfl
  · simp only [Goal.look]
    split
    · exact ⟨rfl, rfl⟩
    · exact ⟨rfl, rfl⟩
    · dsimp only; split <;> exact ⟨rfl, rfl⟩

/-- What is left of that. -/
def left (s : S) : Nat := match s.goal with
  | some g => if g.live then (mostLooks - g.looks) + (mostReturns - g.returns) + 1 else mostLooks + mostReturns + 1
  | none => mostLooks + mostReturns + 1

theorem left_most (s : S) : left s ≤ mostLooks + mostReturns + 1 := by
  unfold left; split
  · split <;> omega
  · exact Nat.le_refl _

/-- Every event but one leaves as much as there was, and that one takes a look away or ends the turn. -/
theorem left_less {w : World} {e : Event} (h : Good w) (f : fair w e) (tu : w.s.turn.isSome) (tu' : (w.step e).s.turn.isSome) :
    left (w.step e).s + asked w e ≤ left w.s := by
  rw [step_s] at tu' ⊢
  have same : ∀ {s : S}, (∀ g', s.goal = some g' → ∃ g, w.s.goal = some g ∧ g'.live = g.live ∧ g'.looks = g.looks ∧ g'.returns = g.returns) →
      s.goal.isSome = w.s.goal.isSome → left s + 0 ≤ left w.s := by
    intro s a b
    unfold left
    cases q : s.goal with
    | none => cases q' : w.s.goal with
      | none => exact Nat.le_refl _
      | some g => simp [q, q'] at b
    | some g' => obtain ⟨g, go, x, y, z⟩ := a g' q; rw [go]; simp only [x, y, z]; exact Nat.le_refl _
  cases e with
  | wants wants policy subject asked =>
    cases go : w.s.goal with
    | none => have := left_most (apply w.s (.wants wants policy subject asked)).1; have b : left w.s = mostLooks + mostReturns + 1 := by simp only [left, go]
              rw [b]; exact this
    | some o =>
      simp only [apply, go, tu, if_true, Bool.true_and, left, Completion.asked]
      cases li : o.live <;> simp [Goal.renew]
  | required lines =>
    cases go : w.s.goal with
    | none => have := left_most (apply w.s (.required lines)).1; have b : left w.s = mostLooks + mostReturns + 1 := by simp only [left, go]
              rw [b]; exact this
    | some o => exact same (fun g' e => by simp only [apply, go, Option.some.injEq] at e; subst e; exact ⟨o, go, rfl, rfl, rfl⟩) (by simp [apply, go])
  | checked era found =>
    refine same (fun g' e => ?_) (by simp [apply])
    simp only [apply, Option.map_eq_some_iff] at e
    obtain ⟨g, go, e⟩ := e; refine ⟨g, go, ?_⟩; split at e <;> subst e <;> exact ⟨rfl, rfl, rfl⟩
  | judged check yes =>
    refine same (fun g' e => ?_) (by simp [apply])
    simp only [apply, Option.map_eq_some_iff] at e
    obtain ⟨g, go, e⟩ := e; subst e; exact ⟨g, go, rfl, rfl, rfl⟩
  | accepted why =>
    refine same (fun g' e => ?_) (by simp [apply])
    simp only [apply, Option.map_eq_some_iff] at e
    obtain ⟨g, go, e⟩ := e; refine ⟨g, go, ?_⟩; split at e <;> subst e <;> exact ⟨rfl, rfl, rfl⟩
  | looked subject policy =>
    cases go : w.s.goal with
    | none => simp [apply, go, left, Completion.asked, S.claims]
    | some g =>
      cases cl : g.claim with
      | none =>
        have a : Completion.asked w (.looked subject policy) = 0 := by simp [Completion.asked, S.claims, go, tu, cl]
        rw [a]
        simp only [apply, go, cl]
        split
        · simp only [left, go]; exact Nat.le_refl _
        · exact Nat.le_refl _
      | some words =>
        have li : g.live := ((h g go).claims (by simp [cl])).2
        have a : Completion.asked w (.looked subject policy) = 1 := by simp [Completion.asked, S.claims, go, tu, cl]
        rw [a]
        simp only [apply, go, cl] at tu' ⊢
        simp only [Goal.look, Verdict.next] at tu' ⊢
        split at tu' <;> rename_i nx <;> simp only [left, go, li, if_true]
        · split at nx
          · cases nx
          · split at nx
            · rename_i q; have := q.2.2; omega
            · split at nx <;> cases nx
        · split at nx
          · cases nx
          · split at nx
            · cases nx
            · split at nx
              · rename_i q; have := q.2.2; omega
              · cases nx
        · simp at tu'
  | begins job => simp only [fair] at f; simp [Option.isNone_iff_eq_none.1 f] at tu
  | wakes job => simp only [fair] at f; simp [Option.isNone_iff_eq_none.1 f] at tu
  | finish words =>
    cases go : w.s.goal with
    | none => simp only [apply, go] at tu'; cases q : w.s.turn <;> simp [q] at tu'
    | some g =>
      obtain ⟨j, q⟩ := Option.isSome_iff_exists.1 tu
      cases li : g.live
      · simp [apply, go, q, li] at tu'
      · cases bu : w.s.busy
        · simp only [apply, go, q, li, bu]
          exact same (fun g' e => by simp only [Bool.not_true, Bool.false_eq_true, if_false, Option.some.injEq] at e; subst e; exact ⟨g, go, li.symm, rfl, rfl⟩) (by simp [go])
        · simp [apply, go, q, li, bu] at tu'
  | becomes job => exact Nat.le_refl _
  | workers busy => exact Nat.le_refl _
  | ends => simp [apply] at tu'
  | halted => simp [apply] at tu'
  | parted => simp [apply] at tu'
  | other => exact Nat.le_refl _

/-- **V-ENDS.** From any moment, somebody is asked to look seven times at most before the turn ends: three times because the
work changed meanwhile, three times because it is sent back, and once more. -/
theorem the_turn_ends : ∀ (es : List Event) {w v : World}, Good w → run w es = some v → w.s.turn.isSome → asks w es ≤ left w.s ∧ left w.s ≤ 7
  | [], w, _, _, _, _ => ⟨Nat.zero_le _, left_most _⟩
  | e :: es, w, v, h, r, tu => by
    refine ⟨?_, left_most _⟩
    simp only [run] at r
    split at r
    case isFalse => cases r
    rename_i f
    simp only [asks]
    by_cases tu' : (w.step e).s.turn.isSome
    · have a := (the_turn_ends es (h.step f) r tu').1
      have b := left_less h f tu tu'
      simp only [tu', if_true]; omega
    · simp only [tu', Bool.false_eq_true, if_false, Nat.add_zero]
      have one : 1 ≤ left w.s := by unfold left; split <;> (try split) <;> omega
      have : asked w e ≤ 1 := by unfold asked; split <;> (try split) <;> omega
      omega

/-- What ends a piece of work: that somebody looked at it, that the owner stopped it, or that this is a copy of an agent. -/
def closes : Event → Bool
  | .looked _ _ | .halted | .parted => true
  | _ => false

/-- **V-BASE.** Until then, whatever turns come and go, what is looked at in the end is all that was changed since the work began,
what was asked for stays asked for, and so nothing that workers do is outside of it. -/
theorem base_stays (s : S) {g : Goal} (go : s.goal = some g) (on : g.goes_on) {e : Event} (c : closes e = false)
    (known : ∀ wants policy subject asked, e = .wants wants policy subject asked → policy ≠ 0) :
    ∃ g', (apply s e).1.goal = some g' ∧ g'.goes_on ∧ g'.base = g.base ∧ g'.first = g.first ∧ (g.asked → g'.asked) ∧ ∀ o ∈ g.orders ++ g.fresh, o ∈ g'.orders ++ g'.fresh := by
  have keep : ∀ {g' : Goal}, g'.subject = g.subject → g'.policy = g.policy → g'.goes_on := by
    intro g' a b; unfold Goal.goes_on at on ⊢; rw [a, b]; exact on
  have as_is : (apply s e).1.goal = some g → ∃ g', (apply s e).1.goal = some g' ∧ g'.goes_on ∧ g'.base = g.base ∧ g'.first = g.first ∧ (g.asked → g'.asked) ∧ ∀ o ∈ g.orders ++ g.fresh, o ∈ g'.orders ++ g'.fresh :=
    fun h => ⟨g, h, on, rfl, rfl, id, fun _ => id⟩
  cases e with
  | wants wants policy subject asked =>
    have p := known wants policy subject asked rfl
    have os : ∀ now, g.orders_of now = g.orders ++ g.fresh := fun now => by simp [Goal.orders_of, on]
    refine ⟨_, by simp only [apply, go]; rfl, ?_⟩
    split <;> exact ⟨by simp [Goal.goes_on, Goal.renew, p], by simp [Goal.renew, on], by simp [Goal.renew, on],
      fun a => by simp [Goal.renew, on, a], fun o m => List.mem_append_left _ (by simp only [Goal.renew, os]; exact m)⟩
  | required lines =>
    exact ⟨{ g with fresh := g.fresh ++ lines }, by simp [apply, go], keep rfl rfl, rfl, rfl, id, fun o m => by
      simp only [List.mem_append] at m ⊢; rcases m with m | m <;> simp [m]⟩
  | checked era f =>
    simp only [apply, go, Option.map_some]
    split
    · exact ⟨_, rfl, keep rfl rfl, rfl, rfl, id, fun _ => id⟩
    · exact ⟨_, rfl, on, rfl, rfl, id, fun _ => id⟩
  | judged check yes => simp only [apply, go, Option.map_some]; exact ⟨_, rfl, keep rfl rfl, rfl, rfl, id, fun _ => id⟩
  | accepted why =>
    simp only [apply, go, Option.map_some]
    split
    · exact ⟨_, rfl, keep rfl rfl, rfl, rfl, id, fun _ => id⟩
    · exact ⟨_, rfl, on, rfl, rfl, id, fun _ => id⟩
  | begins job => simp only [apply, go, Option.map_some]; exact ⟨_, rfl, keep rfl rfl, rfl, rfl, id, fun _ => id⟩
  | finish words =>
    cases tu : s.turn with
    | none => exact as_is (by simp [apply, go, tu])
    | some j =>
      simp only [apply, go, tu]
      split
      · exact ⟨_, rfl, on, rfl, rfl, id, fun _ => id⟩
      · split
        · exact ⟨_, rfl, on, rfl, rfl, id, fun _ => id⟩
        · exact ⟨_, rfl, keep rfl rfl, rfl, rfl, id, fun _ => id⟩
  | looked => cases c
  | halted => cases c
  | parted => cases c
  | _ => exact as_is go

/-- And a yes or no of the owner's after the turn asks for one look. -/
theorem looked_once {s : S} (tu : s.turn = none) (subject policy : Nat) (h : ∀ g, s.goal = some g → g.claim = none) : ¬ (apply s (.looked subject policy)).1.claims := by
  cases go : s.goal with
  | none => simp [apply, go, S.claims]
  | some g =>
    simp only [apply, go, h g go]
    split
    · simp [S.claims, tu]
    · rename_i a; simp [S.claims, tu, go, a]

/-- The goal is still the same piece of work after every one of these: no look at it ended it, and nobody stopped it. -/
def S.onAll (s : S) : List Event → Bool
  | [] => true
  | e :: es => (apply s e).1.goal.any (·.goes_on) && (apply s e).1.onAll es

def S.after (s : S) (es : List Event) : S := es.foldl (fun s e => (apply s e).1) s

theorem base_same {s : S} {g g' : Goal} (go : s.goal = some g) (on : g.goes_on) {e : Event} (go' : (apply s e).1.goal = some g') (on' : g'.goes_on) :
    g'.base = g.base ∧ g'.first = g.first ∧ (g.asked → g'.asked) ∧ ∀ o ∈ g.orders ++ g.fresh, o ∈ g'.orders ++ g'.fresh := by
  have p : g'.policy ≠ 0 := by simp only [Goal.goes_on, Bool.and_eq_true, decide_eq_true_eq] at on'; exact on'.2
  by_cases c : closes e
  · cases e with
    | looked subject policy =>
      simp only [apply, go] at go'
      split at go'
      · simp only [Goal.look] at go'
        split at go' <;> simp only [Option.some.injEq] at go' <;> subst go' <;> exact ⟨rfl, rfl, id, fun _ => id⟩
      · split at go'
        · simp only [Option.some.injEq] at go'; subst go'; exact ⟨rfl, rfl, id, fun _ => id⟩
        · rw [go] at go'; cases go'; exact ⟨rfl, rfl, id, fun _ => id⟩
    | halted => simp only [apply, go, Option.map_some, Option.some.injEq] at go'; subst go'; exact ⟨rfl, rfl, id, fun _ => id⟩
    | parted => simp [apply] at go'
    | _ => cases c
  · have known : ∀ wants policy subject asked, e = .wants wants policy subject asked → policy ≠ 0 := by
      intro wants policy subject asked q; subst q
      simp only [apply, go, Option.some.injEq] at go'
      subst go'; revert p; split <;> exact id
    obtain ⟨x, a, _, b⟩ := base_stays s go on (by simpa using c) known
    rw [a] at go'; cases go'; exact b

/-- **W-WORK.** However many turns, workers, looks and orders come and go: as long as it is the same piece of work, it is
compared with how it was when that began, and all that was asked for stays asked for. `base_stays` says what alone can end it. -/
theorem base_over_time : ∀ (es : List Event) {s : S} {g : Goal}, s.goal = some g → g.goes_on → s.onAll es →
    ∃ g', (s.after es).goal = some g' ∧ g'.goes_on ∧ g'.base = g.base ∧ g'.first = g.first ∧ (g.asked → g'.asked) ∧ ∀ o ∈ g.orders ++ g.fresh, o ∈ g'.orders ++ g'.fresh
  | [], s, g, go, on, _ => ⟨g, go, on, rfl, rfl, id, fun _ => id⟩
  | e :: es, s, g, go, on, all => by
    simp only [S.onAll, Bool.and_eq_true, Option.any_eq_true] at all
    obtain ⟨⟨x, gx, ox⟩, rest⟩ := all
    obtain ⟨a, b, c, d⟩ := base_same go on gx ox
    obtain ⟨g', q, r, a', b', c', d'⟩ := base_over_time es gx ox rest
    exact ⟨g', q, r, a'.trans a, b'.trans b, c' ∘ c, fun o m => d' o (d o m)⟩

end Harness.Completion
