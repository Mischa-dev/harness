/-
The money of one agent: what core/{apply,next,state,jobs}.blood do to `Budget` and to the workers,
and when agent/live.blood and full/crew.blood let something begin that costs money.

`S` and `apply` are what one event does. `World` and `step` are the program around it, with its disk.
Fields marked "ghost" aren't in the program. They say what things really cost, so that there is
something to compare the program's own sums with.
-/
import Machine
namespace Harness.Budget

structure Worker where
  n : Nat
  limit : W
  day : W
  /-- ghost: what it will have cost in the end -/
  cost : Nat := 0
  /-- ghost: the allowance it was hired on -/
  epoch : Nat := 0
  deriving Repr, DecidableEq

structure S where
  time : W := 0#64
  day : W := 0#64
  spent : W := 0#64
  total : W := 0#64
  reserved : W := 0#64
  asking : Bool := false
  workers : List Worker := []
  /-- ghost: how many allowances there have been. A new day begins one, and so does the owner. -/
  epoch : Nat := 0
  /-- ghost: what the running model call will have cost, and the allowance it was made on -/
  callCost : Nat := 0
  callEpoch : Nat := 0
  deriving Repr, DecidableEq

/-- The time of the newest event never goes back. -/
def S.on (s : S) (at_ : W) : S := { s with time := smax at_ s.time }

/-- A day begins, with nothing spent. -/
def S.begins (s : S) (day : W) : S := { s with day, spent := 0#64, epoch := s.epoch + 1 }

/-- `Budget.turn_to` -/
def S.turn (s : S) (offset : BitVec 32) : S :=
  if dayOf s.time offset = s.day then s
  else s.begins (dayOf s.time offset)

/-- `Budget.spend`, for the model call that has just ended -/
def S.settle (s : S) (cost : W) : S :=
  { s with spent := satAdd s.spent cost, total := satAdd s.total cost, reserved := 0#64, asking := false }

inductive Event
  /-- `Asked` and `Thinks`. `busy`: there are open calls, or no such job. `cost` is a ghost. -/
  | asked (reserve : W) (offset : BitVec 32) (busy : Bool) (cost : Nat)
  /-- `busy`: there are open calls, or a turn. -/
  | drove (offset : BitVec 32) (busy : Bool)
  | replied (cost : W)
  /-- `Failed` and `Refused`. `free`: the provider was busy, or refused. -/
  | failed (free : Bool)
  | cut (cost : W)
  | halted
  | parted
  /-- `fresh`: neither too many messages nor a provider that refuses was the reason to pause. -/
  | resumed (fresh : Bool)
  | spent (by_ : W) (offset : BitVec 32)
  /-- `cost` is a ghost. -/
  | hired (n : Nat) (limit : W) (cost : Nat)
  | returned (n : Nat) (cost : W)
  | dismissed (n : Nat)
  /-- None of the others touches any of this. -/
  | other
  deriving Repr, DecidableEq

/-- Which of the changes that this proof led to are in the code. All `false` is core/ as it is. -/
structure Code where
  /-- What was spent counts until a day begins that is later than the one it was spent on. -/
  clock : Bool := false
  /-- Before a worker's limit is set aside, the day is turned. -/
  hire : Bool := false
  /-- Workers from before a fresh allowance give nothing back to it. -/
  resume : Bool := false
  /-- A worker's limit has to fit into what is left for ever, too. -/
  total : Bool := false
  deriving Repr, DecidableEq

/-- `Budget.reserve` and what goes with it in `State.ask` -/
def S.ask (s : S) (reserve : W) (cost : Nat) : S :=
  { s with asking := true, reserved := reserve, callCost := cost, callEpoch := s.epoch }

/-- `ask` with nothing to set aside, and nobody asked. -/
def S.rest (s : S) : S := { s with reserved := 0#64 }

def S.add (s : S) (by_ : W) : S := { s with spent := changed s.spent by_, total := changed s.total by_ }

def S.hire (s : S) (n : Nat) (limit : W) (cost : Nat) : S :=
  { s with workers := s.workers ++ [{ n, limit, day := s.day, cost, epoch := s.epoch }]
           spent := satAdd s.spent limit, total := satAdd s.total limit }

def S.halt (s : S) : S := if s.asking then s.settle s.reserved else s

/-- `State.apply` in core/apply.blood, as far as it is about money. -/
def apply (c : Code) (s : S) (at_ : W) (e : Event) : S :=
  let s := s.on at_
  match e with
  | .asked reserve offset busy cost =>
    if s.asking || busy then s else (s.turn offset).ask reserve cost
  | .drove offset busy => if s.asking || busy then s else (s.turn offset).rest
  | .replied cost => if s.asking then s.settle cost else s
  | .failed free => if s.asking then s.settle (if free then 0#64 else s.reserved) else s
  | .cut cost => if s.asking then { s with reserved := umin cost s.reserved } else s
  | .halted => s.halt
  | .parted => { s.halt with workers := [] }
  | .resumed fresh =>
    if fresh then
      { s with spent := 0#64, epoch := s.epoch + 1
               workers := if c.resume then s.workers.map (fun w => { w with day := most }) else s.workers }
    else s
  | .spent by_ offset => (s.turn offset).add by_
  | .hired n limit cost => s.hire n limit cost
  | .returned n cost =>
    match s.workers.find? (·.n == n) with
    | none => s
    | some w =>
      let left := 0#64 - (w.limit - umin cost w.limit)
      { s with workers := s.workers.eraseP (·.n == n)
               spent := if w.day = s.day then changed s.spent left else s.spent
               total := changed s.total left }
  | .dismissed n => { s with workers := s.workers.eraseP (·.n == n) }
  | .other => s

/-- `State.recover` in core/next.blood: nobody knows how far a call got, so it counts as the most. -/
def recover (c : Code) (s : S) : S :=
  if s.asking then apply c (apply c s s.time (.cut s.reserved)) s.time (.failed false) else s

/-! ### When something may begin -/

structure Rules where
  daily : W
  total : W := most
  reserve : W
  offset : BitVec 32 := 0#32
  deriving Repr, DecidableEq

/-- What today's money has gone to already, in `broke` and in `State.money`. -/
def today (c : Code) (s : S) (r : Rules) (now : W) : W :=
  if (if c.clock then (dayOf now r.offset).sle s.day else s.day == dayOf now r.offset) then s.spent else 0#64

/-- `broke` in core/next.blood says nothing against setting aside `x`. -/
def admits (c : Code) (s : S) (r : Rules) (now x : W) : Bool :=
  !decide (r.total < satAdd s.total x) && !decide (r.daily < satAdd (today c s r now) x)

/-- `State.money` -/
def left (c : Code) (s : S) (r : Rules) (now : W) : W :=
  r.daily - umin (satAdd (today c s r now) s.reserved) r.daily

/-- `delegate` in full/crew.blood finds enough for a worker. A sum that is too large traps. -/
def affords (c : Code) (s : S) (r : Rules) (now limit : W) : Bool :=
  decide (limit.toNat + r.reserve.toNat < 2 ^ 64) && !decide (left c s r now < limit + r.reserve)
  && (!c.total || !decide (r.total < satAdd (satAdd s.total s.reserved) (limit + r.reserve)))

/-- One helper that was asked and hasn't been paid for. All of it is a ghost. -/
structure Held where
  reserve : W
  cost : Nat
  epoch : Nat
  deriving Repr, DecidableEq

structure World where
  mem : S := {}
  /-- What a crash goes back to. -/
  disk : S := {}
  /-- Helpers that are being asked. The program does nothing else meanwhile. -/
  held : List Held := []
  /-- ghost: what was really spent on each allowance, counted when it begins -/
  real : Nat → Nat := fun _ => 0
  realTotal : Nat := 0

inductive Do
  | ask (now at_ : W) (r : Rules) (cost : Nat)
  | drove (at_ : W) (offset : BitVec 32)
  | reply (at_ cost : W)
  | fail (at_ : W) (free : Bool)
  | cut (at_ cost : W)
  | halt (at_ : W)
  | resume (at_ : W) (fresh : Bool)
  /-- Readers and sorters: `Spent` with the most that all of them can cost. -/
  | helpers (now at_ : W) (r : Rules) (costs : List Nat)
  /-- One of them answered: `Spent` with what is left over, below zero. -/
  | helped (at_ : W) (offset : BitVec 32)
  /-- One of them may have worked, and nobody knows. -/
  | unheard
  | hire (now at_ : W) (r : Rules) (n : Nat) (limit : W) (cost : Nat)
  | returned (at_ : W) (n : Nat) (cost : W)
  | dismiss (at_ : W) (n : Nat)
  | other (at_ : W)
  | save
  | crash
  deriving Repr, DecidableEq

def bump (f : Nat → Nat) (e x : Nat) : Nat → Nat := fun i => if i = e then f i + x else f i

def sum : List Nat → Nat
  | [] => 0
  | x :: xs => x + sum xs

/-- What goes out was saved before, so nothing is lost of it in a crash. -/
def World.begin (w : World) (m : S) (cost : Nat) (held : List Held := []) : World :=
  { mem := m, disk := m, held, real := bump w.real m.epoch cost, realTotal := w.realTotal + cost }

/-- What the program does, if it can do this now. -/
def step (c : Code) (w : World) : Do → Option World
  | .ask now at_ r cost =>
    if !w.mem.asking && w.held.isEmpty && admits c w.mem r now r.reserve then
      some (w.begin (apply c w.mem at_ (.asked r.reserve r.offset false cost)) cost)
    else none
  | .drove at_ o => if w.held.isEmpty then some { w with mem := apply c w.mem at_ (.drove o false) } else none
  | .reply at_ cost => some { w with mem := apply c w.mem at_ (.replied cost) }
  | .fail at_ free => some { w with mem := apply c w.mem at_ (.failed free) }
  | .cut at_ cost => some { w with mem := apply c w.mem at_ (.cut cost) }
  | .halt at_ => some { w with mem := apply c w.mem at_ .halted }
  | .resume at_ fresh => if w.held.isEmpty then some { w with mem := apply c w.mem at_ (.resumed fresh) } else none
  | .helpers now at_ r costs =>
    let x := r.reserve * BitVec.ofNat 64 costs.length
    if !w.mem.asking && w.held.isEmpty && decide (r.reserve.toNat * costs.length < 2 ^ 63) && admits c w.mem r now x then
      let m := apply c w.mem at_ (.spent x r.offset)
      some (w.begin m (sum costs) (costs.map fun k => { reserve := r.reserve, cost := k, epoch := m.epoch }))
    else none
  | .helped at_ o =>
    match w.held with
    | [] => none
    | h :: hs => some { w with mem := apply c w.mem at_ (.spent (0#64 - (h.reserve - BitVec.ofNat 64 h.cost)) o), held := hs }
  | .unheard => match w.held with | [] => none | _ :: hs => some { w with held := hs }
  | .hire now at_ r n limit cost =>
    if w.held.isEmpty && affords c w.mem r now limit then
      let m := if c.hire then apply c w.mem at_ (.spent 0#64 r.offset) else w.mem
      some (w.begin (apply c m at_ (.hired n limit cost)) cost)
    else none
  | .returned at_ n cost => some { w with mem := apply c w.mem at_ (.returned n cost) }
  | .dismiss at_ n => some { w with mem := apply c w.mem at_ (.dismissed n) }
  | .other at_ => some { w with mem := apply c w.mem at_ .other }
  | .save => some { w with disk := w.mem }
  | .crash => some { w with mem := recover c w.disk, held := [] }

/-! ### What has to be assumed -/

/-- The owner's day never goes back, as the log has it and as the clock has it. -/
def clocks (c : Code) (s : S) (now at_ : W) (o : BitVec 32) : Bool :=
  let d := dayOf (smax at_ s.time) o
  s.day.sle d && (dayOf now o).sle d && (c.clock || s.day.sle (dayOf now o))

def turns (s : S) (at_ : W) (o : BitVec 32) : Bool := s.day.sle (dayOf (smax at_ s.time) o)

/-- Which assumptions are made. A false one shows what can happen without. -/
structure Given where
  /-- Nothing costs more than was set aside for it, or than is said later. -/
  prices : Bool := true
  clock : Bool := true
  /-- A worker is hired on the day that the budget is at. -/
  hire : Bool := true
  /-- Nobody hired today is still at work when the owner gives a fresh allowance. -/
  resume : Bool := true

/-- `M` is the most that `daily_limit` ever is in this life. -/
def fair (c : Code) (g : Given) (M : Nat) (w : World) : Do → Bool
  | .ask now at_ r cost =>
    decide (r.daily.toNat ≤ M) && (!g.prices || decide (cost ≤ r.reserve.toNat)) && (!g.clock || clocks c w.mem now at_ r.offset)
  | .drove at_ o => !g.clock || turns w.mem at_ o
  | .reply _ cost => !g.prices || !w.mem.asking || decide (w.mem.callCost ≤ cost.toNat) && decide (cost.toNat ≤ w.mem.reserved.toNat)
  | .fail _ free => !g.prices || !w.mem.asking || !free || w.mem.callCost == 0
  | .cut _ cost => !g.prices || !w.mem.asking || decide (w.mem.callCost ≤ cost.toNat)
  | .helpers now at_ r costs =>
    decide (r.daily.toNat ≤ M) && (!g.prices || costs.all fun k => decide (k ≤ r.reserve.toNat)) && (!g.clock || clocks c w.mem now at_ r.offset)
  | .helped at_ o => !g.clock || turns w.mem at_ o
  | .resume _ fresh => !g.resume || !fresh || c.resume || w.mem.workers.all fun k => k.day != w.mem.day
  | .hire now at_ r _ limit cost =>
    decide (r.daily.toNat ≤ M) && decide (limit.toNat < 2 ^ 63) && (!g.prices || decide (cost ≤ limit.toNat))
    && (!g.hire || if c.hire then clocks c w.mem now at_ r.offset else w.mem.day == dayOf now r.offset)
  | .returned _ n cost => !g.prices || w.mem.workers.all fun k => k.n != n || decide (k.cost ≤ cost.toNat)
  | .halt _ | .unheard | .dismiss _ _ | .other _ | .save | .crash => true

/-- For the limit that is never given back, `T` is the most that it ever is. As the code is, it doesn't hold for workers. -/
def fairTotal (c : Code) (T : Nat) : Do → Bool
  | .ask _ _ r _ | .helpers _ _ r _ => decide (r.total.toNat ≤ T)
  | .hire _ _ r _ _ _ => c.total && decide (r.total.toNat ≤ T)
  | _ => true

/-- A life: each of these is something the program can do then, and fair. -/
def run (c : Code) (g : Given) (M : Nat) (w : World) : List Do → Option World
  | [] => some w
  | d :: ds => if fair c g M w d then (step c w d).bind (run c g M · ds) else none

end Harness.Budget
