/-
Nobody passes on more than they have. `Less` is an order on what somebody may do, and every hand over goes down in it: to a worker,
and to whoever is held to further rules, however often in a row. So whatever the last one of such a row may do, the first one may, too.
-/
import Authority
namespace Harness.Authority

/-- Whoever is held to `q` is held to all that `p` says, and may be to more. -/
structure Less (q p : Policy) : Prop where
  guarded : ∀ x ∈ p.guarded, x ∈ q.guarded
  secret : ∀ x ∈ p.secret, x ∈ q.secret
  forbidden : ∀ x ∈ p.forbidden, x ∈ q.forbidden
  asks : ∀ x ∈ p.asks, x ∈ q.asks
  free : ∀ x, q.free x = true → p.free x = true

theorem Less.same (p : Policy) : Less p p := ⟨fun _ h => h, fun _ h => h, fun _ h => h, fun _ h => h, fun _ h => h⟩

theorem Less.trans {a b c : Policy} (h : Less a b) (k : Less b c) : Less a c :=
  ⟨fun x m => h.guarded x (k.guarded x m), fun x m => h.secret x (k.secret x m), fun x m => h.forbidden x (k.forbidden x m),
   fun x m => h.asks x (k.asks x m), fun x m => k.free x (h.free x m)⟩

theorem more_of {α} {a b : List α} (f : α → Bool) (h : ∀ x ∈ a, x ∈ b) (k : a.any f = true) : b.any f = true := by
  obtain ⟨x, m, t⟩ := List.any_eq_true.mp k
  exact List.any_eq_true.mpr ⟨x, h x m, t⟩

/-- What is denied stays denied, and what needs a yes still needs one. -/
theorem no_wall_moves {q p : Policy} (h : Less q p) (e : Effect) : (p.check e).rank ≤ (q.check e).rank := by
  cases e with
  | read x =>
    cases x with
    | none => simp [Policy.check]
    | some x =>
      by_cases a : p.secret.any (touches x) = true
      · simp [Policy.check, a, more_of _ h.secret a]
      · simp [Policy.check, a, Decision.rank]
  | write x =>
    cases x with
    | none => simp [Policy.check]
    | some x =>
      by_cases a : p.guarded.any (within x) = true
      · simp [Policy.check, a, more_of _ h.guarded a]
      · by_cases b : p.secret.any (touches x) = true
        · simp [Policy.check, b, more_of _ h.secret b]
        · by_cases c : p.free x = true
          · simp [Policy.check, a, b, c, Decision.rank]
          · have d : q.free x = false := by
              cases k : q.free x with
              | false => rfl
              | true => exact absurd (h.free x k) c
            simp [Policy.check, d, Decision.rank]
            split <;> simp
  | run n args =>
    by_cases a : forced n args = true
    · simp [Policy.check, a]
    · by_cases b : p.forbidden.any (·.fits n args) = true
      · simp [Policy.check, b, more_of _ h.forbidden b]
      · simp [Policy.check, a, b, Decision.rank]
  | send => simp [Policy.check]
  | ask => simp [Policy.check]
  | action n =>
    by_cases a : p.asks.contains n = true
    · have b : q.asks.contains n = true := List.contains_iff_mem.mpr (h.asks n (List.contains_iff_mem.mp a))
      simp only [Policy.check, a, b, if_true]
      exact Nat.le_refl _
    · simp only [Policy.check, a]
      exact Nat.zero_le _

/-- The same of whole calls: what runs for whoever has less would run for whoever gave it, with the same yes and no other. -/
theorem no_call_gains {q p : Policy} (h : Less q p) (c : Call) (yes : Bool) (goes : q.goes c yes = true) : p.goes c yes = true := by
  simp only [Policy.goes, Bool.and_eq_true] at goes ⊢
  refine ⟨?_, ?_⟩
  · rw [List.all_eq_true] at goes ⊢
    intro e m
    have was := goes.1 e m
    have less := no_wall_moves h e
    revert was less
    cases p.check e <;> cases q.check e <;> simp [Decision.rank]
  · have last := goes.2
    by_cases a : p.asks.contains c.tool = true
    · have b : q.asks.contains c.tool = true := List.contains_iff_mem.mpr (h.asks _ (List.contains_iff_mem.mp a))
      rw [b] at last
      rw [a]
      exact last
    · simp only [Bool.not_eq_true] at a
      simp only [a, Bool.not_false, Bool.or_true]

/-- No yes opens a wall, whether it is for this call or for good. -/
theorem no_yes_opens_a_wall (p : Policy) (c : Call) (yes : Bool) (e : Effect) (m : e ∈ c.effects) (wall : p.check e = .deny) : p.goes c yes = false := by
  cases k : p.goes c yes with
  | false => rfl
  | true =>
    simp only [Policy.goes, Bool.and_eq_true] at k
    have a := List.all_eq_true.mp k.1 e m
    rw [wall] at a
    exact absurd a (by simp)

/-- A yes for good is for the tool. What it does besides, such as spending, still needs one of its own. -/
theorem a_yes_for_good_is_for_the_tool (p : Policy) (c : Call) (name : String) (m : .action name ∈ c.effects) (other : name ≠ c.tool)
    (asked : p.asks.contains name = true) : p.goes c false = false := by
  cases k : p.goes c false with
  | false => rfl
  | true =>
    simp only [Policy.goes, Bool.and_eq_true] at k
    have a := List.all_eq_true.mp k.1 _ m
    simp only [Policy.check, asked, if_true] at a
    simp [Effect.isOf, other] at a

/-- A worker has less than whoever hired it: `delegate` looked at each place. -/
theorem worker_has_less (p : Policy) (given : List Path) (may : p.gives given = true) : Less (p.worker given) p := by
  refine ⟨fun _ h => h, fun _ h => h, fun _ h => h, fun _ h => h, fun x k => ?_⟩
  obtain ⟨g, m, a⟩ := List.any_eq_true.mp (show given.any (within x) = true from k)
  have ok := of_decide_eq_true (List.all_eq_true.mp may g m)
  have free : p.free g = true := by
    cases f : p.free g with
    | true => rfl
    | false => exact absurd (show p.check (.write (some g)) = .deny by simp [Policy.check, f]) ok
  unfold Policy.free at free ⊢
  cases o : p.only with
  | none => rfl
  | some places =>
    rw [o] at free
    obtain ⟨b, mb, c⟩ := List.any_eq_true.mp (show places.any (within g) = true from free)
    exact List.any_eq_true.mpr ⟨b, mb, List.isPrefixOf_iff_prefix.mpr ((List.isPrefixOf_iff_prefix.mp c).trans (List.isPrefixOf_iff_prefix.mp a))⟩

/-- All that a worker may change is in a place that it was given. -/
theorem worker_changes_its_own (p : Policy) (given : List Path) (x : Path) (may : (p.worker given).check (.write (some x)) = .allow) : ∃ g ∈ given, g <+: x := by
  have free : given.any (within x) = true := by
    cases f : given.any (within x) with
    | true => rfl
    | false => exact absurd may (by simp [Policy.check, Policy.free, Policy.worker, f])
  obtain ⟨g, m, a⟩ := List.any_eq_true.mp free
  exact ⟨g, m, List.isPrefixOf_iff_prefix.mp a⟩

/-- Handed on, however often: to a worker, or under further rules. -/
inductive Handed : Policy → Policy → Prop where
  | itself (p : Policy) : Handed p p
  | worker {q p : Policy} (given : List Path) (may : q.gives given = true) (h : Handed q p) : Handed (q.worker given) p
  | held {r q p : Policy} (less : Less r q) (h : Handed q p) : Handed r p

theorem nobody_passes_on_more {q p : Policy} (h : Handed q p) : Less q p := by
  induction h with
  | itself p => exact Less.same p
  | worker given may _ ih => exact (worker_has_less _ given may).trans ih
  | held less _ ih => exact less.trans ih

/-- Whatever the last one may do, by itself or with a yes, the first one may, with the same. -/
theorem no_call_of_the_last_is_beyond_the_first {q p : Policy} (h : Handed q p) (c : Call) (yes : Bool) (goes : q.goes c yes = true) : p.goes c yes = true :=
  no_call_gains (nobody_passes_on_more h) c yes goes

/-- The promises aren't empty: a worker writes where it was given a place, and nowhere else. -/
def some_agent : Policy := { guarded := [["tests"]], secret := [[".env"]], forbidden := [⟨"sh", []⟩], asks := ["spend"] }
example : some_agent.gives [["src"]] = true := by decide +kernel
example : (some_agent.worker [["src"]]).check (.write (some ["src", "a.py"])) = .allow := by decide +kernel
example : (some_agent.worker [["src"]]).check (.write (some ["docs", "a.md"])) = .deny := by decide +kernel
example : some_agent.gives [["tests", "deep"]] = false := by decide +kernel
example : (some_agent.worker [["src"]]).goes ⟨"buy", [.action "spend"], false⟩ true = true := by decide +kernel
example : (some_agent.worker [["src"]]).goes ⟨"buy", [.action "spend"], true⟩ false = false := by decide +kernel

end Harness.Authority
