/-
`kept` is about each allowance. This says how many of those there are: a new day brings one, and so does the
owner's yes to go on. Without it, a program that begins a new allowance with every call would keep to its limit too.
-/
import Budget
namespace Harness.Budget

/-- How many allowances there were beyond one for each day. -/
def S.extra (s : S) : Int := s.epoch - s.day.toInt

theorem sle_int {a b : W} (h : a.sle b) : a.toInt ≤ b.toInt := by simpa [BitVec.sle_eq_decide] using h

theorem extra_begins {s : S} {d : W} (h : s.day.sle d) (n : d ≠ s.day) : (s.begins d).extra ≤ s.extra := by
  have := sle_int h
  have : d.toInt ≠ s.day.toInt := fun e => n (BitVec.eq_of_toInt_eq e)
  simp only [S.extra, S.begins]; omega

theorem extra_turn {s : S} {o : BitVec 32} (h : s.day.sle (dayOf s.time o)) : (s.turn o).extra ≤ s.extra := by
  unfold S.turn
  split
  · exact Int.le_refl _
  · rename_i n; exact extra_begins h n

theorem extra_same {s t : S} (e : t.epoch = s.epoch) (d : t.day = s.day) : t.extra = s.extra := by simp only [S.extra, e, d]

theorem extra_ask (s : S) (r : W) (k : Nat) : (s.ask r k).extra = s.extra := extra_same rfl rfl
theorem extra_rest (s : S) : s.rest.extra = s.extra := extra_same rfl rfl
theorem extra_add (s : S) (x : W) : (s.add x).extra = s.extra := extra_same rfl rfl

/-- Which events turn the day, and in whose zone. -/
def Event.zone : Event → Option (BitVec 32)
  | .asked _ o _ _ | .drove o _ | .spent _ o => some o
  | _ => none

def Event.fresh : Event → Bool
  | .resumed f => f
  | _ => false

theorem extra_apply (c : Code) (s : S) (at_ : W) (e : Event) (h : ∀ o, e.zone = some o → s.day.sle (dayOf (smax at_ s.time) o)) :
    (apply c s at_ e).extra ≤ s.extra + (if e.fresh then 1 else 0) := by
  have on : (s.on at_).extra = s.extra := extra_same rfl rfl
  have t : ∀ o, e.zone = some o → ((s.on at_).turn o).extra ≤ s.extra := fun o z => on ▸ extra_turn (s := s.on at_) (h o z)
  have le : ∀ {t : S}, t.epoch = s.epoch → t.day = s.day → t.extra ≤ s.extra := fun e d => Int.le_of_eq (extra_same e d)
  cases e <;> simp only [apply, Event.fresh, Bool.false_eq_true, if_false, Int.add_zero]
  case asked r o b k => split; exact le rfl rfl; rw [extra_ask]; exact t o rfl
  case drove o b => split; exact le rfl rfl; rw [extra_rest]; exact t o rfl
  case spent x o => rw [extra_add]; exact t o rfl
  case resumed f =>
    cases f
    · simp only [Bool.false_eq_true, if_false, Int.add_zero]; exact le rfl rfl
    · simp only [if_true, S.extra, S.on]; omega
  case returned n x => split <;> exact le rfl rfl
  case halted => unfold S.halt; split <;> exact le rfl rfl
  case parted => unfold S.halt; split <;> exact le rfl rfl
  all_goals first | exact le rfl rfl | (split <;> exact le rfl rfl)

theorem extra_recover (c : Code) (s : S) : (recover c s).extra ≤ s.extra := by
  unfold recover
  split
  · have a := extra_apply c s s.time (.cut s.reserved) (by simp [Event.zone])
    have b := extra_apply c (apply c s s.time (.cut s.reserved)) s.time (.failed false) (by simp [Event.zone])
    simp only [Event.fresh, Bool.false_eq_true, if_false, Int.add_zero] at a b
    omega
  · exact Int.le_refl _

def Do.fresh : Do → Nat
  | .resume _ true => 1
  | _ => 0

theorem extra_step {c : Code} {g : Given} (k : g.clock) (l : c.hire → g.hire) {M : Nat} {w w' : World} {d : Do} {B : Int} (m : w.mem.extra ≤ B) (disk : w.disk.extra ≤ B)
    (f : fair c g M w d) (h : step c w d = some w') : w'.mem.extra ≤ B + d.fresh ∧ w'.disk.extra ≤ B + d.fresh := by
  -- For all that doesn't turn the day.
  have still : ∀ at_ e, e.zone = none → e.fresh = false → (apply c w.mem at_ e).extra ≤ B := fun at_ e z n => by
    have := extra_apply c w.mem at_ e (by simp [z]); rw [n] at this; simp at this; omega
  have moves : ∀ at_ e o, e.zone = some o → e.fresh = false → w.mem.day.sle (dayOf (smax at_ w.mem.time) o) → (apply c w.mem at_ e).extra ≤ B :=
    fun at_ e o z n s => by
      have := extra_apply c w.mem at_ e (by intro o' z'; rw [z] at z'; cases z'; exact s); rw [n] at this; simp at this; omega
  cases d <;> simp only [Do.fresh, Int.natCast_zero, Int.add_zero]
  case ask now at_ r cost =>
    simp only [step] at h; split at h <;> cases h
    simp only [fair, k, clocks, Bool.not_true, Bool.false_or, Bool.and_eq_true] at f
    have := moves at_ (.asked r.reserve r.offset false cost) _ rfl rfl f.2.1.1
    exact ⟨this, this⟩
  case drove at_ o =>
    simp only [step] at h; split at h <;> cases h
    simp only [fair, k, turns, Bool.not_true, Bool.false_or] at f
    exact ⟨moves at_ (.drove o false) _ rfl rfl f, disk⟩
  case helpers now at_ r costs =>
    simp only [step] at h; split at h <;> cases h
    simp only [fair, k, clocks, Bool.not_true, Bool.false_or, Bool.and_eq_true] at f
    have := moves at_ (.spent (r.reserve * BitVec.ofNat 64 costs.length) r.offset) _ rfl rfl f.2.1.1
    exact ⟨this, this⟩
  case helped at_ o =>
    simp only [step] at h; split at h <;> cases h
    simp only [fair, k, turns, Bool.not_true, Bool.false_or] at f
    exact ⟨moves at_ (.spent _ o) _ rfl rfl f, disk⟩
  case unheard => simp only [step] at h; split at h <;> cases h; exact ⟨m, disk⟩
  case resume at_ fr =>
    simp only [step] at h; split at h <;> cases h
    have := extra_apply c w.mem at_ (.resumed fr) (by simp [Event.zone])
    cases fr <;> simp [Event.fresh] at this ⊢ <;> constructor <;> omega
  case hire now at_ r n limit cost =>
    simp only [step] at h; split at h <;> cases h
    have after : ∀ s : S, s.extra ≤ B → (apply c s at_ (.hired n limit cost)).extra ≤ B := fun s e => by
      have := extra_apply c s at_ (.hired n limit cost) (by simp [Event.zone]); simp [Event.fresh] at this; omega
    have : (if c.hire then apply c w.mem at_ (.spent 0#64 r.offset) else w.mem).extra ≤ B := by
      split
      · rename_i q
        simp only [fair, l q, q, clocks, Bool.not_true, Bool.false_or, if_true, Bool.and_eq_true] at f
        exact moves at_ (.spent 0#64 r.offset) _ rfl rfl f.2.1.1
      · exact m
    exact ⟨after _ this, after _ this⟩
  case save => simp only [step] at h; cases h; exact ⟨m, m⟩
  case crash => simp only [step] at h; cases h; exact ⟨Int.le_trans (extra_recover c _) disk, disk⟩
  all_goals (simp only [step] at h; cases h; exact ⟨still _ _ rfl rfl, disk⟩)

/-- From any moment to any later one: there are no more new allowances than new days and yeses of the owner to go on. -/
theorem one_a_day (c : Code) (g : Given) (k : g.clock) (l : c.hire → g.hire) (M : Nat) : ∀ (life : List Do) {w w' : World} {B : Int}, w.mem.extra ≤ B → w.disk.extra ≤ B →
    run c g M w life = some w' → w'.mem.extra ≤ B + sum (life.map Do.fresh)
  | [], w, w', B, m, _, h => by simp [run] at h; subst h; simpa [sum] using m
  | d :: ds, w, w', B, m, disk, h => by
    simp only [run] at h
    split at h
    · rename_i f
      cases e : step c w d with
      | none => simp [e] at h
      | some v =>
        simp only [e, Option.bind_some] at h
        have ⟨a, b⟩ := extra_step k l m disk f e
        have := one_a_day c g k l M ds a b h
        simp only [List.map_cons, sum, Int.natCast_add]; omega
    · cases h

end Harness.Budget
