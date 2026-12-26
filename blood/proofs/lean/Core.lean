/- Made by ir2lean.py from what the compiler made of core/. Don't change it. -/
namespace Harness.Core

/-- How a function ends. `poison`: LLVM was promised something that isn't so. `other`: with something not translated. -/
inductive End (α : Type) | is (value : α) | trap | poison | other
  deriving DecidableEq

/-- `harness.core.changed` -/
def changed (arg0 : BitVec 64) (arg1 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((0#64).sle arg1)).getLsbD 0 then
    bif (BitVec.ofBool ((arg0 + arg1).ult arg0)).getLsbD 0 then
      .is (18446744073709551615#64)
    else
      .is ((arg0 + arg1))
  else
    bif (BitVec.ofBool ((0#64).ssubOverflow (9223372036854775807#64))).getLsbD 0 then
      .poison
    else
      bif (BitVec.ofBool (arg1.slt (9223372036854775809#64))).getLsbD 0 then
        bif (BitVec.ofBool ((0#64).ssubOverflow (9223372036854775809#64))).getLsbD 0 then
          .poison
        else
          bif (BitVec.ofBool ((9223372036854775807#64).ult arg0)).getLsbD 0 then
            bif (BitVec.ofBool (arg0.usubOverflow (9223372036854775807#64))).getLsbD 0 then
              .poison
            else
              .is ((arg0 - (9223372036854775807#64)))
          else
            bif (BitVec.ofBool (arg0.usubOverflow arg0)).getLsbD 0 then
              .poison
            else
              .is ((arg0 - arg0))
      else
        bif (BitVec.ofBool ((0#64).ssubOverflow arg1)).getLsbD 0 then
          .poison
        else
          bif (BitVec.ofBool (((0#64) - arg1).ult arg0)).getLsbD 0 then
            bif (BitVec.ofBool (arg0.usubOverflow ((0#64) - arg1))).getLsbD 0 then
              .poison
            else
              .is ((arg0 - ((0#64) - arg1)))
          else
            bif (BitVec.ofBool (arg0.usubOverflow arg0)).getLsbD 0 then
              .poison
            else
              .is ((arg0 - arg0))

/-- `harness.core.Budget.spend` -/
def spend (arg0_48 : BitVec 64) (arg0_56 : BitVec 64) (arg0_64 : BitVec 64) (arg0_96 : BitVec 64) (arg1 : BitVec 64) : End (BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64) :=
  bif (BitVec.ofBool ((arg0_56 + arg1).ult arg0_56)).getLsbD 0 then
    bif (BitVec.ofBool ((arg0_64 + arg1).ult arg0_64)).getLsbD 0 then
      .is (arg0_48, 18446744073709551615#64, 18446744073709551615#64, 0#64, arg0_96)
    else
      .is (arg0_48, 18446744073709551615#64, (arg0_64 + arg1), 0#64, arg0_96)
  else
    bif (BitVec.ofBool ((arg0_64 + arg1).ult arg0_64)).getLsbD 0 then
      .is (arg0_48, (arg0_56 + arg1), 18446744073709551615#64, 0#64, arg0_96)
    else
      .is (arg0_48, (arg0_56 + arg1), (arg0_64 + arg1), 0#64, arg0_96)

/-- `harness.core.Budget.turn_to` -/
def turn_to (arg0_48 : BitVec 64) (arg0_56 : BitVec 64) (arg0_64 : BitVec 64) (arg0_72 : BitVec 64) (arg0_96 : BitVec 64) (arg1 : BitVec 64) : End (BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64) :=
  bif (BitVec.ofBool ((arg1.sdiv (86400000#64)) == arg0_48)).getLsbD 0 then
    .is (arg0_48, arg0_56, arg0_64, arg0_72, arg0_96)
  else
    .is ((arg1.sdiv (86400000#64)), 0#64, arg0_64, arg0_72, 0#64)

/-- `harness.core.day_of` -/
def day_of (arg1_168 : BitVec 32) (arg0 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((arg1_168.signExtend 64).smulOverflow (60000#64))).getLsbD 0 then
    .poison
  else
    bif (BitVec.ofBool (arg0.saddOverflow ((arg1_168.signExtend 64) * (60000#64)))).getLsbD 0 then
      .trap
    else
      .is (((arg0 + ((arg1_168.signExtend 64) * (60000#64))).sdiv (86400000#64)))

/-- `harness.core.State.money` -/
def money (arg0_424 : BitVec 64) (arg0_432 : BitVec 64) (arg0_448 : BitVec 64) (arg1_0 : BitVec 64) (arg1_168 : BitVec 32) (arg2 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((arg1_168.signExtend 64).smulOverflow (60000#64))).getLsbD 0 then
    .poison
  else
    bif (BitVec.ofBool (arg2.saddOverflow ((arg1_168.signExtend 64) * (60000#64)))).getLsbD 0 then
      .trap
    else
      bif (BitVec.ofBool (arg0_424 == ((arg2 + ((arg1_168.signExtend 64) * (60000#64))).sdiv (86400000#64)))).getLsbD 0 then
        bif (BitVec.ofBool ((arg0_432 + arg0_448).ult arg0_432)).getLsbD 0 then
          bif (BitVec.ofBool (arg1_0.ult (18446744073709551615#64))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_0.usubOverflow arg1_0)).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - arg1_0))
          else
            bif (BitVec.ofBool (arg1_0.usubOverflow (18446744073709551615#64))).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - (18446744073709551615#64)))
        else
          bif (BitVec.ofBool (arg1_0.ult (arg0_432 + arg0_448))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_0.usubOverflow arg1_0)).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - arg1_0))
          else
            bif (BitVec.ofBool (arg1_0.usubOverflow (arg0_432 + arg0_448))).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - (arg0_432 + arg0_448)))
      else
        bif (BitVec.ofBool (((0#64) + arg0_448).ult (0#64))).getLsbD 0 then
          bif (BitVec.ofBool (arg1_0.ult (18446744073709551615#64))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_0.usubOverflow arg1_0)).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - arg1_0))
          else
            bif (BitVec.ofBool (arg1_0.usubOverflow (18446744073709551615#64))).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - (18446744073709551615#64)))
        else
          bif (BitVec.ofBool (arg1_0.ult ((0#64) + arg0_448))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_0.usubOverflow arg1_0)).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - arg1_0))
          else
            bif (BitVec.ofBool (arg1_0.usubOverflow ((0#64) + arg0_448))).getLsbD 0 then
              .poison
            else
              .is ((arg1_0 - ((0#64) + arg0_448)))

/-- `harness.core.broke` -/
def broke (arg0_424 : BitVec 64) (arg0_432 : BitVec 64) (arg0_440 : BitVec 64) (arg0_880 : BitVec 64) (arg1_0 : BitVec 64) (arg1_8 : BitVec 64) (arg1_72 : BitVec 64) (arg1_168 : BitVec 32) (arg2 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((4#64).ule arg0_880)).getLsbD 0 then
    .other
  else
    bif (BitVec.ofBool ((arg1_168.signExtend 64).smulOverflow (60000#64))).getLsbD 0 then
      .poison
    else
      bif (BitVec.ofBool (arg2.saddOverflow ((arg1_168.signExtend 64) * (60000#64)))).getLsbD 0 then
        .trap
      else
        bif (BitVec.ofBool (arg0_424 == ((arg2 + ((arg1_168.signExtend 64) * (60000#64))).sdiv (86400000#64)))).getLsbD 0 then
          bif (BitVec.ofBool ((arg0_440 + arg1_8).ult arg0_440)).getLsbD 0 then
            bif (BitVec.ofBool (arg1_72.ult (18446744073709551615#64))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool ((arg0_432 + arg1_8).ult arg0_432)).getLsbD 0 then
                bif (BitVec.ofBool (arg1_0.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_0.ult (arg0_432 + arg1_8))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_72.ult (arg0_440 + arg1_8))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool ((arg0_432 + arg1_8).ult arg0_432)).getLsbD 0 then
                bif (BitVec.ofBool (arg1_0.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_0.ult (arg0_432 + arg1_8))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
        else
          bif (BitVec.ofBool ((arg0_440 + arg1_8).ult arg0_440)).getLsbD 0 then
            bif (BitVec.ofBool (arg1_72.ult (18446744073709551615#64))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool (((0#64) + arg1_8).ult (0#64))).getLsbD 0 then
                bif (BitVec.ofBool (arg1_0.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_0.ult ((0#64) + arg1_8))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_72.ult (arg0_440 + arg1_8))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool (((0#64) + arg1_8).ult (0#64))).getLsbD 0 then
                bif (BitVec.ofBool (arg1_0.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_0.ult ((0#64) + arg1_8))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)

end Harness.Core
