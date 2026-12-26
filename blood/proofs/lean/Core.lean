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
def spend (arg0_a : BitVec 64) (arg0_b : BitVec 64) (arg0_c : BitVec 64) (arg0_d : BitVec 64) (arg1 : BitVec 64) : End (BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64) :=
  bif (BitVec.ofBool ((arg0_b + arg1).ult arg0_b)).getLsbD 0 then
    bif (BitVec.ofBool ((arg0_c + arg1).ult arg0_c)).getLsbD 0 then
      .is (arg0_a, 18446744073709551615#64, 18446744073709551615#64, 0#64, arg0_d)
    else
      .is (arg0_a, 18446744073709551615#64, (arg0_c + arg1), 0#64, arg0_d)
  else
    bif (BitVec.ofBool ((arg0_c + arg1).ult arg0_c)).getLsbD 0 then
      .is (arg0_a, (arg0_b + arg1), 18446744073709551615#64, 0#64, arg0_d)
    else
      .is (arg0_a, (arg0_b + arg1), (arg0_c + arg1), 0#64, arg0_d)

/-- `harness.core.Budget.turn_to` -/
def turn_to (arg0_a : BitVec 64) (arg0_b : BitVec 64) (arg0_c : BitVec 64) (arg0_d : BitVec 64) (arg0_e : BitVec 64) (arg1 : BitVec 64) : End (BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64 × BitVec 64) :=
  bif (BitVec.ofBool ((arg1.sdiv (86400000#64)).sle arg0_a)).getLsbD 0 then
    .is (arg0_a, arg0_b, arg0_c, arg0_d, arg0_e)
  else
    .is ((arg1.sdiv (86400000#64)), 0#64, arg0_c, arg0_d, 0#64)

/-- `harness.core.day_of` -/
def day_of (arg1_a : BitVec 32) (arg0 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((arg1_a.signExtend 64).smulOverflow (60000#64))).getLsbD 0 then
    .poison
  else
    bif (BitVec.ofBool (arg0.saddOverflow ((arg1_a.signExtend 64) * (60000#64)))).getLsbD 0 then
      .trap
    else
      .is (((arg0 + ((arg1_a.signExtend 64) * (60000#64))).sdiv (86400000#64)))

/-- `harness.core.State.money` -/
def money (arg0_a : BitVec 64) (arg0_b : BitVec 64) (arg0_c : BitVec 64) (arg1_a : BitVec 64) (arg1_b : BitVec 32) (arg2 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((arg1_b.signExtend 64).smulOverflow (60000#64))).getLsbD 0 then
    .poison
  else
    bif (BitVec.ofBool (arg2.saddOverflow ((arg1_b.signExtend 64) * (60000#64)))).getLsbD 0 then
      .trap
    else
      bif (BitVec.ofBool (((arg2 + ((arg1_b.signExtend 64) * (60000#64))).sdiv (86400000#64)).sle arg0_a)).getLsbD 0 then
        bif (BitVec.ofBool ((arg0_b + arg0_c).ult arg0_b)).getLsbD 0 then
          bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - arg1_a))
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow (18446744073709551615#64))).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - (18446744073709551615#64)))
        else
          bif (BitVec.ofBool (arg1_a.ult (arg0_b + arg0_c))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - arg1_a))
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow (arg0_b + arg0_c))).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - (arg0_b + arg0_c)))
      else
        bif (BitVec.ofBool (((0#64) + arg0_c).ult (0#64))).getLsbD 0 then
          bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - arg1_a))
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow (18446744073709551615#64))).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - (18446744073709551615#64)))
        else
          bif (BitVec.ofBool (arg1_a.ult ((0#64) + arg0_c))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - arg1_a))
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow ((0#64) + arg0_c))).getLsbD 0 then
              .poison
            else
              .is ((arg1_a - ((0#64) + arg0_c)))

/-- `harness.core.broke` -/
def broke (arg0_a : BitVec 64) (arg0_b : BitVec 64) (arg0_c : BitVec 64) (arg0_d : BitVec 64) (arg1_a : BitVec 64) (arg1_b : BitVec 64) (arg1_c : BitVec 64) (arg1_d : BitVec 32) (arg2 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((4#64).ule arg0_d)).getLsbD 0 then
    .other
  else
    bif (BitVec.ofBool ((arg1_d.signExtend 64).smulOverflow (60000#64))).getLsbD 0 then
      .poison
    else
      bif (BitVec.ofBool (arg2.saddOverflow ((arg1_d.signExtend 64) * (60000#64)))).getLsbD 0 then
        .trap
      else
        bif (BitVec.ofBool (((arg2 + ((arg1_d.signExtend 64) * (60000#64))).sdiv (86400000#64)).sle arg0_a)).getLsbD 0 then
          bif (BitVec.ofBool ((arg0_c + arg1_b).ult arg0_c)).getLsbD 0 then
            bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool ((arg0_b + arg1_b).ult arg0_b)).getLsbD 0 then
                bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_a.ult (arg0_b + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_c.ult (arg0_c + arg1_b))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool ((arg0_b + arg1_b).ult arg0_b)).getLsbD 0 then
                bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_a.ult (arg0_b + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
        else
          bif (BitVec.ofBool ((arg0_c + arg1_b).ult arg0_c)).getLsbD 0 then
            bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool (((0#64) + arg1_b).ult (0#64))).getLsbD 0 then
                bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_a.ult ((0#64) + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_c.ult (arg0_c + arg1_b))).getLsbD 0 then
              .is (0#64)
            else
              bif (BitVec.ofBool (((0#64) + arg1_b).ult (0#64))).getLsbD 0 then
                bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)
              else
                bif (BitVec.ofBool (arg1_a.ult ((0#64) + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  .is (13835058055282163712#64)

/-- `harness.core.Verdict.with` -/
def verdict_with (arg0 : BitVec 8) (arg1 : BitVec 8) : End (BitVec 8) :=
  bif (BitVec.ofBool (arg1 == (1#8))).getLsbD 0 then
    .is (arg0)
  else
    bif (BitVec.ofBool (arg1 == (2#8))).getLsbD 0 then
      .is (2#8)
    else
      bif (BitVec.ofBool (arg1 == (3#8))).getLsbD 0 then
        bif (BitVec.ofBool (arg0 == (2#8))).getLsbD 0 then
          .is (arg0)
        else
          .is (3#8)
      else
        bif (BitVec.ofBool (arg1 == (0#8))).getLsbD 0 then
          bif (BitVec.ofBool (arg0 == (2#8))).getLsbD 0 then
            .is (arg0)
          else
            bif (BitVec.ofBool (arg0 == (3#8))).getLsbD 0 then
              .is (arg0)
            else
              .is (4#8)
        else
          bif (BitVec.ofBool (arg1 == (4#8))).getLsbD 0 then
            bif (BitVec.ofBool (arg0 == (2#8))).getLsbD 0 then
              .is (arg0)
            else
              bif (BitVec.ofBool (arg0 == (1#8))).getLsbD 0 then
                .is (6#8)
              else
                .is (arg0)
          else
            bif (BitVec.ofBool (arg0 == (2#8))).getLsbD 0 then
              .is (arg0)
            else
              .trap

/-- `harness.core.Verdict.next` -/
def verdict_next (arg0 : BitVec 8) (arg1 : BitVec 1) (arg2 : BitVec 1) (arg3 : BitVec 1) (arg4 : BitVec 64) (arg5 : BitVec 64) : End (BitVec 8) :=
  bif ((arg1.setWidth 8).setWidth 1).getLsbD 0 then
    .is (2#8)
  else
    bif (BitVec.ofBool (arg0 == (4#8))).getLsbD 0 then
      bif ((arg2.setWidth 8).setWidth 1).getLsbD 0 then
        bif (BitVec.ofBool (arg4.ult (3#64))).getLsbD 0 then
          .is (0#8)
        else
          .is (2#8)
      else
        .is (2#8)
    else
      bif (BitVec.ofBool (arg0 == (2#8))).getLsbD 0 then
        bif ((arg3.setWidth 8).setWidth 1).getLsbD 0 then
          bif (BitVec.ofBool (arg5.ult (3#64))).getLsbD 0 then
            .is (1#8)
          else
            .is (2#8)
        else
          .is (2#8)
      else
        .is (2#8)

/-- `harness.core.State.short_for` -/
def short_for (arg0_a : BitVec 64) (arg0_b : BitVec 64) (arg0_c : BitVec 64) (arg0_d : BitVec 64) (arg1_a : BitVec 64) (arg1_b : BitVec 64) (arg1_c : BitVec 64) (arg1_d : BitVec 32) (arg2 : BitVec 64) (arg3 : BitVec 64) : End (BitVec 64) :=
  bif (BitVec.ofBool ((arg1_d.signExtend 64).smulOverflow (60000#64))).getLsbD 0 then
    .poison
  else
    bif (BitVec.ofBool (arg2.saddOverflow ((arg1_d.signExtend 64) * (60000#64)))).getLsbD 0 then
      .trap
    else
      bif (BitVec.ofBool (((arg2 + ((arg1_d.signExtend 64) * (60000#64))).sdiv (86400000#64)).sle arg0_a)).getLsbD 0 then
        bif (BitVec.ofBool ((arg0_b + arg0_d).ult arg0_b)).getLsbD 0 then
          bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - arg1_a).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow (18446744073709551615#64))).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - (18446744073709551615#64)).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
        else
          bif (BitVec.ofBool (arg1_a.ult (arg0_b + arg0_d))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - arg1_a).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow (arg0_b + arg0_d))).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - (arg0_b + arg0_d)).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
      else
        bif (BitVec.ofBool (((0#64) + arg0_d).ult (0#64))).getLsbD 0 then
          bif (BitVec.ofBool (arg1_a.ult (18446744073709551615#64))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - arg1_a).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow (18446744073709551615#64))).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - (18446744073709551615#64)).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
        else
          bif (BitVec.ofBool (arg1_a.ult ((0#64) + arg0_d))).getLsbD 0 then
            bif (BitVec.ofBool (arg1_a.usubOverflow arg1_a)).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - arg1_a).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
          else
            bif (BitVec.ofBool (arg1_a.usubOverflow ((0#64) + arg0_d))).getLsbD 0 then
              .poison
            else
              bif (BitVec.ofBool (arg3.uaddOverflow arg1_b)).getLsbD 0 then
                .trap
              else
                bif (BitVec.ofBool ((arg1_a - ((0#64) + arg0_d)).ult (arg3 + arg1_b))).getLsbD 0 then
                  .is (0#64)
                else
                  bif (BitVec.ofBool ((arg0_c + arg3).ult arg0_c)).getLsbD 0 then
                    bif (BitVec.ofBool (((18446744073709551615#64) + arg1_b).ult (18446744073709551615#64))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((18446744073709551615#64) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                  else
                    bif (BitVec.ofBool (((arg0_c + arg3) + arg1_b).ult (arg0_c + arg3))).getLsbD 0 then
                      bif (BitVec.ofBool (arg1_c.ult (18446744073709551615#64))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)
                    else
                      bif (BitVec.ofBool (arg1_c.ult ((arg0_c + arg3) + arg1_b))).getLsbD 0 then
                        .is (0#64)
                      else
                        .is (13835058055282163712#64)

end Harness.Core
