/-
`kept` is about each allowance. This says how many of those there are: a new day brings one, and so does the
owner's yes to go on. Without it, a program that begins a new allowance with every call would keep to its limit too.
-/
import Budget
namespace Harness.Budget

/-- How many allowances there were beyond one for each day. -/
def S.extra (s : S) : Int := s.epoch - s.day.toInt

theorem sle_int {a b : W} (h : a.sle b) : a.toInt ≤ b.toInt := by simpa [BitVec.sle_eq_decide] using h

theorem extra_turn {c : Code} (k : c.clock) {s : S} {o : BitVec 32} : (s.turn c o).extra ≤ s.extra := by
  have later : ∀ d : W, d.sle s.day = false → (s.begins d).extra ≤ s.extra := fun d h => by
    simp only [BitVec.sle_eq_decide, decide_eq_false_iff_not] at h
    simp only [S.extra, S.begins]; omega
  unfold S.turn S.turn_to Code.counts; rw [k]; simp only [if_true]
  split
  · exact Int.le_refl _
  · rename_i n; exact later _ (by simpa using n)

theorem extra_same {s t : S} (e : t.epoch = s.epoch) (d : t.day = s.day) : t.extra = s.extra := by simp only [S.extra, e, d]

theorem extra_ask (s : S) (r : W) (k : Nat) : (s.ask r k).extra = s.extra := extra_same rfl rfl
theorem extra_rest (s : S) : s.rest.extra = s.extra := extra_same rfl rfl
theorem extra_add (s : S) (x : W) : (s.add x).extra = s.extra := extra_same rfl rfl

def Event.fresh : Event → Bool
  | .resumed f => f
  | _ => false

theorem extra_apply {c : Code} (k : c.clock) (s : S) (at_ : W) (e : Event) :
    (apply c s at_ e).extra ≤ s.extra + (if e.fresh then 1 else 0) := by
  have t : ∀ o, ((s.on at_).turn c o).extra ≤ s.extra := fun o => extra_turn k (s := s.on at_)
  have le : ∀ {t : S}, t.epoch = s.epoch → t.day = s.day → t.extra ≤ s.extra := fun e d => Int.le_of_eq (extra_same e d)
  cases e <;> simp only [apply, Event.fresh, Bool.false_eq_true, if_false, Int.add_zero]
  case asked r o b k => split; exact le rfl rfl; rw [extra_ask]; exact t o
  case drove o b => split; exact le rfl rfl; rw [extra_rest]; exact t o
  case spent x o => rw [extra_add]; exact t o
  case resumed f =>
    cases f
    · simp only [Bool.false_eq_true, if_false, Int.add_zero]; exact le rfl rfl
    · simp only [if_true, S.extra, S.on]; omega
  case returned n x => split <;> exact le rfl rfl
  case halted => unfold S.halt; split <;> exact le rfl rfl
  case parted => unfold S.halt; split <;> exact le rfl rfl
  all_goals first | exact le rfl rfl | (split <;> exact le rfl rfl)

theorem extra_recover {c : Code} (k : c.clock) (s : S) : (recover c s).extra ≤ s.extra := by
  unfold recover
  split
  · have a := extra_apply k s s.time (.cut s.reserved)
    have b := extra_apply k (apply c s s.time (.cut s.reserved)) s.time (.failed false)
    simp only [Event.fresh, Bool.false_eq_true, if_false, Int.add_zero] at a b
    omega
  · exact Int.le_refl _

def Do.fresh : Do → Nat
  | .resume _ true => 1
  | _ => 0

theorem extra_step {c : Code} (k : c.clock) {w w' : World} {d : Do} {B : Int} (m : w.mem.extra ≤ B) (disk : w.disk.extra ≤ B)
    (h : step c w d = some w') : w'.mem.extra ≤ B + d.fresh ∧ w'.disk.extra ≤ B + d.fresh := by
  have still : ∀ (s : S) at_ e, s.extra ≤ B → e.fresh = false → (apply c s at_ e).extra ≤ B := fun s at_ e l n => by
    have := extra_apply k s at_ e; rw [n] at this; simp at this; omega
  cases d <;> simp only [Do.fresh, Int.natCast_zero, Int.add_zero]
  case ask => simp only [step] at h; split at h <;> cases h; exact ⟨still _ _ _ m rfl, still _ _ _ m rfl⟩
  case drove => simp only [step] at h; split at h <;> cases h; exact ⟨still _ _ _ m rfl, disk⟩
  case helpers => simp only [step] at h; split at h <;> cases h; exact ⟨still _ _ _ m rfl, still _ _ _ m rfl⟩
  case helped => simp only [step] at h; split at h <;> cases h; exact ⟨still _ _ _ m rfl, disk⟩
  case unheard => simp only [step] at h; split at h <;> cases h; exact ⟨m, disk⟩
  case resume at_ fr =>
    simp only [step] at h; split at h <;> cases h
    have := extra_apply k w.mem at_ (.resumed fr)
    cases fr <;> simp [Event.fresh] at this ⊢ <;> constructor <;> omega
  case hire now at_ r n limit cost =>
    simp only [step] at h; split at h <;> cases h
    have : (if c.hire && !(dayOf now r.offset).sle w.mem.day then apply c w.mem at_ (.spent 0#64 r.offset) else w.mem).extra ≤ B := by
      split
      · exact still _ _ _ m rfl
      · exact m
    exact ⟨still _ _ _ this rfl, still _ _ _ this rfl⟩
  case save => simp only [step] at h; cases h; exact ⟨m, m⟩
  case crash => simp only [step] at h; cases h; exact ⟨Int.le_trans (extra_recover k _) disk, disk⟩
  all_goals (simp only [step] at h; cases h; exact ⟨still _ _ _ m rfl, disk⟩)

/-- Any life at all: each of these is something the program can do then. Unlike `run` it assumes nothing: things may cost more
than was set aside, clocks may show anything, and limits may be as large as they like. -/
def does (c : Code) (w : World) : List Do → Option World
  | [] => some w
  | d :: ds => (step c w d).bind (does c · ds)

theorem extra_does {c : Code} (k : c.clock) : ∀ (life : List Do) {w w' : World} {B : Int}, w.mem.extra ≤ B → w.disk.extra ≤ B →
    does c w life = some w' → w'.mem.extra ≤ B + sum (life.map Do.fresh)
  | [], w, w', B, m, _, h => by simp [does] at h; subst h; simpa [sum] using m
  | d :: ds, w, w', B, m, disk, h => by
    simp only [does] at h
    cases e : step c w d with
    | none => simp [e] at h
    | some v =>
      simp only [e, Option.bind_some] at h
      have ⟨a, b⟩ := extra_step k m disk e
      have := extra_does k ds a b h
      simp only [List.map_cons, sum, Int.natCast_add]; omega

/-- **B-ALLOWANCE.** From any moment to any later one there are no more new allowances than the day number has gone up, and
yeses of the owner to go on. This is so of every life there is, whatever things cost and clocks show. -/
theorem one_a_day (life : List Do) {w w' : World} {B : Int} (m : w.mem.extra ≤ B) (d : w.disk.extra ≤ B)
    (h : does {} w life = some w') : w'.mem.extra ≤ B + sum (life.map Do.fresh) := extra_does rfl life m d h

end Harness.Budget
