/-
Who may do what, as `Policy.check` in walls/policy.blood says it, and what a worker gets of it, as `Kit.prepare` in full/staff.blood
makes it. A path is what it really is below the work area, with links followed: that is `Policy.locate`, which asks the disk and isn't here.
-/
namespace Harness.Authority

abbrev Path := List String

inductive Effect where
  /-- `none` if that is outside the work area. -/
  | read (at_ : Option Path)
  | write (at_ : Option Path)
  | run (program : String) (args : List String)
  | send
  /-- The tool asks by itself. -/
  | ask
  | action (name : String)
  deriving Repr, DecidableEq

/-- Forbids a program with all of these arguments, or altogether if there are none. -/
structure Rule where
  program : String
  args : List String := []
  deriving Repr, DecidableEq

structure Policy where
  guarded : List Path := []
  /-- The only places that may be changed. Without it, all that isn't guarded. -/
  only : Option (List Path) := none
  secret : List Path := []
  forbidden : List Rule := []
  /-- Actions and tools that need a yes. -/
  asks : List String := []
  deriving Repr, DecidableEq

/-- From the most to the least that one can have. -/
inductive Decision where
  | allow | asks | deny
  deriving Repr, DecidableEq

def Decision.rank : Decision → Nat | .allow => 0 | .asks => 1 | .deny => 2

/-- Whether a path is this place, or below it. -/
def within (x place : Path) : Bool := place.isPrefixOf x

/-- `secret_in`, for one of them: at any depth, and `.env` stands for `.env.local` too. -/
def touches (x secret : Path) : Bool :=
  (List.range x.length).any (fun i => secret.isPrefixOf (x.drop i)) || secret == [".env"] && x.any (·.startsWith ".env.")

/-- `is_forced_push`. -/
def forced (program : String) (args : List String) : Bool :=
  program == "git" && ((args.dropWhile (· != "push")).drop 1).any fun a =>
    a.startsWith "--force" || a.startsWith "-" && !a.startsWith "--" && a.contains 'f' || a.startsWith "+" && decide (1 < a.length)

def Rule.fits (r : Rule) (program : String) (args : List String) : Bool := r.program == program && r.args.all args.contains

def Policy.free (p : Policy) (x : Path) : Bool := match p.only with
  | none => true
  | some places => places.any (within x)

/-- `Policy.check`. -/
def Policy.check (p : Policy) : Effect → Decision
  | .read none | .write none => .deny
  | .read (some x) => if p.secret.any (touches x) then .deny else .allow
  | .write (some x) => if p.guarded.any (within x) || p.secret.any (touches x) || !p.free x then .deny else .allow
  | .run program args => if forced program args || p.forbidden.any (·.fits program args) then .deny else .allow
  | .send => .allow
  | .ask => .asks
  | .action name => if p.asks.contains name then .asks else .allow

/-- What a worker gets that was given these places: all that its agent is held to, and these places alone. -/
def Policy.worker (p : Policy) (given : List Path) : Policy := { p with only := some given }

/-- `delegate` in full/crew.blood: it hires nobody for a place that the agent can't change itself. -/
def Policy.gives (p : Policy) (given : List Path) : Bool := given.all fun g => p.check (.write (some g)) ≠ .deny

/-- A call of a tool, and whether its owner has said yes to it for good. -/
structure Call where
  tool : String
  effects : List Effect
  stands : Bool := false

/-- `asks_for` in walls/gate.blood: it asks because of the tool, and not because of what it does. -/
def Effect.isOf (tool : String) : Effect → Bool
  | .ask => true
  | .action name => name == tool
  | _ => false

/-- `Gate.clear`: whether a call runs. `yes` is the owner's to exactly this one. -/
def Policy.goes (p : Policy) (c : Call) (yes : Bool) : Bool :=
  c.effects.all (fun e => match p.check e with
    | .allow => true
    | .asks => yes || e.isOf c.tool && c.stands
    | .deny => false)
  && (yes || c.stands || !p.asks.contains c.tool)

end Harness.Authority
