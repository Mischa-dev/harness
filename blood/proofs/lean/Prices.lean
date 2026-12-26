/-
What is set aside for a call is enough for any that the settings allow. `kept` assumes this (`Given.prices`), and here is why
it may: `Price.cost` is `Profile.cost` in wire/profile.blood, and `reserved` is what `Home.agent` in home/home.blood makes of
the settings. What stays assumed is that the provider bills by these prices, and no more tokens than it was allowed.
-/
import Sums
namespace Harness.Budget

/-- Micro-dollars for a million tokens. -/
structure Price where
  input : Nat
  output : Nat
  cacheRead : Nat
  cacheWrite : Nat
  deriving Repr, DecidableEq

structure Usage where
  input : Nat
  output : Nat
  cacheRead : Nat
  cacheWrite : Nat
  deriving Repr, DecidableEq

/-- Sums and products stop at the most there is. -/
def cap (x : Nat) : Nat := min x (2 ^ 64 - 1)

/-- `Profile.cost`, rounded up. -/
def Price.cost (p : Price) (u : Usage) : Nat :=
  let total := cap (cap (cap (cap (u.input * p.input) + cap (u.output * p.output)) + cap (u.cacheRead * p.cacheRead)) + cap (u.cacheWrite * p.cacheWrite))
  total / 1000000 + if total % 1000000 = 0 then 0 else 1

def Price.dearest (p : Price) : Nat := max p.input (max p.cacheRead p.cacheWrite)

/-- What one model needs set aside. A sum that is too large traps there, and the agent doesn't start. -/
def Price.reserved (p : Price) (context most : Nat) : Nat := ((context + most) * p.dearest + most * p.output + 999999) / 1000000

/-- **No call that the settings allow costs more than was set aside for it**, for all prices. The reserve of an agent is the
largest of its models', so it is at least this. -/
theorem reserve_covers (p : Price) (u : Usage) (context most : Nat) (words : u.input + u.cacheRead + u.cacheWrite ≤ context + most)
    (answer : u.output ≤ most) : p.cost u ≤ p.reserved context most := by
  have a := Nat.mul_le_mul_left u.input (show p.input ≤ p.dearest by unfold Price.dearest; omega)
  have b := Nat.mul_le_mul_left u.cacheRead (show p.cacheRead ≤ p.dearest by unfold Price.dearest; omega)
  have c := Nat.mul_le_mul_left u.cacheWrite (show p.cacheWrite ≤ p.dearest by unfold Price.dearest; omega)
  have d := Nat.mul_le_mul_right p.output answer
  have e := Nat.mul_le_mul_right p.dearest words
  simp only [Nat.add_mul] at e
  simp only [Price.cost, Price.reserved, cap, Nat.add_mul]
  split <;> omega

/-- **PB-5.** Rounded down, it was a millionth of a dollar too little for real prices. -/
theorem a_millionth_short :
    ({ input := 150000, output := 600000, cacheRead := 0, cacheWrite := 0 } : Price).cost ⟨110001, 10000, 0, 0⟩
      = ((100001 + 10000) * 150000 + 10000 * 600000) / 1000000 + 1 := by decide +kernel

/-- Neither did anybody look at what reading from the cache costs, where that is the dearest. -/
theorem dear_cache :
    ({ input := 1000000, output := 0, cacheRead := 2000000, cacheWrite := 0 } : Price).cost ⟨0, 0, 100, 0⟩ = 200 ∧ (100 * max 1000000 0 + 999999) / 1000000 = 100 := by decide +kernel

end Harness.Budget
