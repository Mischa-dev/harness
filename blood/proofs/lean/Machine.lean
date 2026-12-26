/-
Whole numbers as the program has them: 64 bits, `u64` and `i64` alike, told apart by the operation.
Compiled.lean proves that these are what the compiler makes of core/.
-/
namespace Harness

abbrev W := BitVec 64

def most : W := BitVec.allOnes 64

/-- `std.u64.saturating_add` -/
def satAdd (a b : W) : W := if a + b < a then most else a + b
/-- `std.num.min<u64>` -/
def umin (a b : W) : W := if a < b then a else b
/-- `std.num.max<i64>` -/
def smax (a b : W) : W := if b.slt a then a else b

/-- `changed` in core/apply.blood: `by` is an `i64`. -/
def changed (total by_ : W) : W :=
  if (0#64).sle by_ then satAdd total by_
  else total - umin total (0#64 - smax by_ (0#64 - 9223372036854775807#64))

def day : W := 86400000#64

/-- Minutes east of UTC, an `i32`, in milliseconds. -/
def ahead (offset : BitVec 32) : W := offset.signExtend 64 * 60000#64

/-- `day_of` in core/next.blood, where the sum doesn't trap. -/
def dayOf (now : W) (offset : BitVec 32) : W := (now + ahead offset).sdiv day

end Harness
