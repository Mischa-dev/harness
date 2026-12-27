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
  /-- For a request that reads more tokens than this, all of it costs so many millionths as much. 0 if it doesn't matter. -/
  over : Nat := 0
  moreIn : Nat := 1000000
  moreOut : Nat := 1000000
  deriving Repr, DecidableEq

structure Usage where
  input : Nat
  output : Nat
  cacheRead : Nat
  cacheWrite : Nat
  deriving Repr, DecidableEq

/-- Sums and products stop at the most there is. -/
def cap (x : Nat) : Nat := min x (2 ^ 64 - 1)

/-- `times` in wire/profile.blood. -/
def raised (price more : Nat) : Nat := cap (cap (price * more) + 999999) / 1000000

/-- `Price.at`: what a request that reads so many tokens is billed by. -/
def Price.at (p : Price) (tokens : Nat) : Price :=
  if p.over = 0 ∨ tokens ≤ p.over then p else
    { input := raised p.input p.moreIn, output := raised p.output p.moreOut, cacheRead := raised p.cacheRead p.moreIn, cacheWrite := raised p.cacheWrite p.moreIn }

/-- What a request costs by one list of prices, rounded up. -/
def Price.bill (p : Price) (u : Usage) : Nat :=
  let total := cap (cap (cap (cap (u.input * p.input) + cap (u.output * p.output)) + cap (u.cacheRead * p.cacheRead)) + cap (u.cacheWrite * p.cacheWrite))
  total / 1000000 + if total % 1000000 = 0 then 0 else 1

/-- `Profile.cost`. -/
def Price.cost (p : Price) (u : Usage) : Nat := (p.at (cap (cap (u.input + u.cacheRead) + u.cacheWrite))).bill u

def Price.dearest (p : Price) : Nat := max p.input (max p.cacheRead p.cacheWrite)

def Price.aside (p : Price) (context most : Nat) : Nat := ((context + most) * p.dearest + most * p.output + 999999) / 1000000

/-- What one model needs set aside. A sum that is too large traps there, and the agent doesn't start. -/
def Price.reserved (p : Price) (context most : Nat) : Nat := (p.at (context + most)).aside context most

theorem bill_covered (p : Price) (u : Usage) (context most : Nat) (words : u.input + u.cacheRead + u.cacheWrite ≤ context + most)
    (answer : u.output ≤ most) : p.bill u ≤ p.aside context most := by
  have a := Nat.mul_le_mul_left u.input (show p.input ≤ p.dearest by unfold Price.dearest; omega)
  have b := Nat.mul_le_mul_left u.cacheRead (show p.cacheRead ≤ p.dearest by unfold Price.dearest; omega)
  have c := Nat.mul_le_mul_left u.cacheWrite (show p.cacheWrite ≤ p.dearest by unfold Price.dearest; omega)
  have d := Nat.mul_le_mul_right p.output answer
  have e := Nat.mul_le_mul_right p.dearest words
  simp only [Nat.add_mul] at e
  simp only [Price.bill, Price.aside, cap, Nat.add_mul]
  split <;> omega

/-- What the settings let through: a price is at most a million dollars and 99 cents and a bit, and more is never less than once as much.
`Setting.dollars` in settings/settings.blood and `longer` in home/home.blood see to that. -/
structure Price.Fits (p : Price) : Prop where
  input : p.input < 1000001000000
  output : p.output < 1000001000000
  cacheRead : p.cacheRead < 1000001000000
  cacheWrite : p.cacheWrite < 1000001000000
  moreIn : 1000000 ≤ p.moreIn
  moreOut : 1000000 ≤ p.moreOut

/-- Nothing gets cheaper for a request that reads a lot, also not where a product stops at the most there is. -/
theorem raised_more {price more : Nat} (small : price < 1000001000000) (least : 1000000 ≤ more) : price ≤ raised price more := by
  have a : price * 1000000 ≤ price * more := Nat.mul_le_mul_left _ least
  simp only [raised, cap]
  omega

theorem aside_mono {p q : Price} (i : p.input ≤ q.input) (o : p.output ≤ q.output) (r : p.cacheRead ≤ q.cacheRead) (w : p.cacheWrite ≤ q.cacheWrite)
    (context most : Nat) : p.aside context most ≤ q.aside context most := by
  have a := Nat.mul_le_mul_left (context + most) (show p.dearest ≤ q.dearest by unfold Price.dearest; omega)
  have b := Nat.mul_le_mul_left most o
  unfold Price.aside
  omega

/-- **No call that the settings allow costs more than was set aside for it**, for all prices they allow, also where a request that
reads a lot costs more. The reserve of an agent is the largest of its models', so it is at least this. -/
theorem reserve_covers (p : Price) (fits : p.Fits) (u : Usage) (context most : Nat) (words : u.input + u.cacheRead + u.cacheWrite ≤ context + most)
    (answer : u.output ≤ most) : p.cost u ≤ p.reserved context most := by
  have capped : cap (cap (u.input + u.cacheRead) + u.cacheWrite) ≤ context + most := by unfold cap; omega
  have own := bill_covered p u context most words answer
  unfold Price.cost Price.reserved
  by_cases long : p.over = 0 ∨ context + most ≤ p.over
  · have short : p.over = 0 ∨ cap (cap (u.input + u.cacheRead) + u.cacheWrite) ≤ p.over := by omega
    simp only [Price.at, if_pos long, if_pos short]
    exact own
  · by_cases short : p.over = 0 ∨ cap (cap (u.input + u.cacheRead) + u.cacheWrite) ≤ p.over
    · simp only [Price.at, if_neg long, if_pos short]
      exact Nat.le_trans own (aside_mono (raised_more fits.input fits.moreIn) (raised_more fits.output fits.moreOut)
        (raised_more fits.cacheRead fits.moreIn) (raised_more fits.cacheWrite fits.moreIn) context most)
    · simp only [Price.at, if_neg long, if_neg short]
      exact bill_covered _ u context most words answer

/-- With one price for all, what is set aside for a model that asks five times as much for long requests is a fifth of what one costs. -/
theorem long_and_dear :
    ({ input := 100000, output := 500000, cacheRead := 10000, cacheWrite := 125000, over := 100000, moreIn := 5000000, moreOut := 5000000 } : Price).cost ⟨0, 8192, 0, 120000⟩ = 95480
      ∧ ({ input := 100000, output := 500000, cacheRead := 10000, cacheWrite := 125000 } : Price).reserved 111808 8192 = 19096 := by decide +kernel

/-- **PB-5.** Rounded down, it was a millionth of a dollar too little for real prices. -/
theorem a_millionth_short :
    ({ input := 150000, output := 600000, cacheRead := 0, cacheWrite := 0 } : Price).cost ⟨110001, 10000, 0, 0⟩
      = ((100001 + 10000) * 150000 + 10000 * 600000) / 1000000 + 1 := by decide +kernel

/-- Neither did anybody look at what reading from the cache costs, where that is the dearest. -/
theorem dear_cache :
    ({ input := 1000000, output := 0, cacheRead := 2000000, cacheWrite := 0 } : Price).cost ⟨0, 0, 100, 0⟩ = 200 ∧ (100 * max 1000000 0 + 999999) / 1000000 = 100 := by decide +kernel

end Harness.Budget
