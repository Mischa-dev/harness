/-
A request is never taken for less than it is, in a life of any length: so whoever has room for what it is taken for has room for it.
-/
import Room
namespace Harness.Room

theorem tokens_split (a b : List Piece) : tokens (a ++ b) = tokens a + tokens b := by simp [tokens]

theorem same_tokens {a b : List Piece} (h : a.Perm b) : tokens a = tokens b := by
  unfold tokens
  exact (h.map (·.tokens)).sum_nat

theorem an_eighth_at_most {l : List Piece} (h : ∀ p ∈ l, p.fair) : bytes l ≤ 8 * tokens l := by
  induction l with
  | nil => simp [bytes, tokens]
  | cons p l ih =>
    have a := (h p (List.mem_cons_self ..)).2
    have b := ih fun q m => h q (List.mem_cons_of_mem _ m)
    simp only [bytes, tokens, List.map_cons, List.sum_cons] at b ⊢
    omega

/-- What a step brings is fair. -/
def Step.fair : Step → Prop
  | .came p => p.fair
  | _ => True

def Talk.sound (t : Talk) : Prop := (∀ p ∈ t.sent, p.fair) ∧ tokens t.sent ≤ t.taken

theorem step_sound {t u : Talk} {s : Step} (h : t.sound) (f : s.fair) (e : t.step s = some u) : u.sound := by
  cases s with
  | came p =>
    simp only [Talk.step, Option.some.injEq] at e
    subst e
    refine ⟨fun q m => ?_, ?_⟩
    · cases List.mem_cons.mp m with
      | inl a => exact a ▸ f
      | inr a => exact h.1 q a
    · have a := h.2
      have b := f.1
      simp only [tokens, List.map_cons, List.sum_cons] at a ⊢
      omega
  | counted =>
    simp only [Talk.step, Option.some.injEq] at e
    subst e
    exact ⟨h.1, Nat.le_refl _⟩
  | put_away gone rest =>
    simp only [Talk.step] at e
    split at e
    · rename_i p
      simp only [Option.some.injEq] at e
      subst e
      have same := List.isPerm_iff.mp p
      have all : ∀ q ∈ gone ++ rest, q.fair := fun q m => h.1 q (same.mem_iff.mp m)
      refine ⟨fun q m => all q (List.mem_append_right _ m), ?_⟩
      have a := an_eighth_at_most fun q m => all q (List.mem_append_left _ m)
      have b := h.2
      rw [← same_tokens same, tokens_split] at b
      simp only
      omega
    · exact absurd e (by simp)

/-- However long it goes on, and in whatever order it is told, counted and put away. -/
theorem never_taken_for_less {l : List Step} {t u : Talk} (h : t.sound) (f : ∀ s ∈ l, s.fair) (e : t.life l = some u) : u.sound := by
  induction l generalizing t with
  | nil => simp only [Talk.life, Option.some.injEq] at e; exact e ▸ h
  | cons s l ih =>
    simp only [Talk.life] at e
    cases k : t.step s with
    | none => rw [k] at e; exact absurd e (by simp)
    | some v =>
      rw [k] at e
      exact ih (step_sound h (f s (List.mem_cons_self ..)) k) (fun q m => f q (List.mem_cons_of_mem _ m)) e

theorem what_is_taken_to_fit_fits {l : List Step} {u : Talk} (room : Nat) (f : ∀ s ∈ l, s.fair) (e : ({} : Talk).life l = some u) (fits : u.taken ≤ room) : tokens u.sent ≤ room :=
  Nat.le_trans (never_taken_for_less (t := {}) ⟨by simp, by simp [tokens]⟩ f e).2 fits

/-- And it isn't taken for more than eight times what it is, once the provider has counted. -/
example : (({} : Talk).life [.came ⟨800, 100⟩, .counted, .put_away [⟨800, 100⟩] []]).map (·.taken) = some 0 := by decide +kernel

end Harness.Room
