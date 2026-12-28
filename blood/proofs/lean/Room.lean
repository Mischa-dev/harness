/-
How the core counts what a request will come to, before anybody has counted it: `State.would_read` in core/next.blood and
`State.trim` in core/fold.blood. The provider's own count of the last request, a token for each byte that came since, and an eighth
of the bytes that were put away.
-/
namespace Harness.Room

/-- A piece of what is sent. How many tokens it is, only the provider knows. -/
structure Piece where
  bytes : Nat
  tokens : Nat
  deriving Repr, DecidableEq

/-- No token is shorter than a byte, and none longer than eight. -/
def Piece.fair (p : Piece) : Prop := p.tokens ≤ p.bytes ∧ p.bytes ≤ 8 * p.tokens

structure Talk where
  /-- What is in it, and what the program takes it for. -/
  sent : List Piece := []
  taken : Nat := 0
  deriving Repr, DecidableEq

def tokens (l : List Piece) : Nat := (l.map (·.tokens)).sum
def bytes (l : List Piece) : Nat := (l.map (·.bytes)).sum

inductive Step where
  /-- Words, results, a new start: all that is added. -/
  | came (p : Piece)
  /-- The provider answered and said how much it was. -/
  | counted
  /-- All that is long and old was put away, and `rest` of the conversation is left. -/
  | put_away (gone rest : List Piece)

/-- `none` where the core can't do that. -/
def Talk.step (t : Talk) : Step → Option Talk
  | .came p => some { sent := p :: t.sent, taken := t.taken + p.bytes }
  | .counted => some { t with taken := tokens t.sent }
  | .put_away gone rest => if (gone ++ rest).isPerm t.sent then some { sent := rest, taken := t.taken - bytes gone / 8 } else none

def Talk.life (t : Talk) : List Step → Option Talk
  | [] => some t
  | s :: l => (t.step s).bind (·.life l)

end Harness.Room
