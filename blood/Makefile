# Builds every program into bin/. `make small` builds them for size, which is how they are shipped.
export PATH := $(HOME)/.blood/bin:$(PATH)
PROGRAMS := tiny broker fake trial bench exam harness
FLAGS ?= --release
OUT ?= bin
# What is built for size goes through a compiler that takes it further. docs/size.md says how.
ifneq ($(findstring --opt z,$(FLAGS)),)
export BLOOD_CC := $(CURDIR)/tools/small-clang
endif

all: $(PROGRAMS:%=$(OUT)/%) $(OUT)/shop $(OUT)/libharness.so
small:
	$(MAKE) FLAGS="--release --opt z --lto full" -B all
# For ARM64 machines. Linking needs an ARM64 C library, such as Debian's gcc-aarch64-linux-gnu.
arm64:
	$(MAKE) OUT=bin/arm64 FLAGS="--release --opt z --lto full --target aarch64-linux-gnu" -B all

# Blood knows what changed, so make always asks it.
$(OUT)/%: FORCE
	@mkdir -p $(OUT) && cd $* && blood build harness.$*.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

# The program is called `harness`, and lives in `full`.
$(OUT)/harness: FORCE
	@mkdir -p $(OUT) && cd full && blood build harness.full.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

$(OUT)/shop: FORCE
	@mkdir -p $(OUT) && cd examples/shop && blood build harness.shop.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

$(OUT)/iq-ask: FORCE
	@mkdir -p $(OUT) && cd iq/ask && blood build harness.iq.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

$(OUT)/store-bench: FORCE
	@mkdir -p $(OUT) && cd store/bench && blood build harness.store_bench.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

# `harness hook` and `harness page` are the same as these. `page` by itself is for other assistants.
# make bin/hook bin/page

# For programs in other languages, with its C header beside it.
$(OUT)/libharness.so: FORCE
	@mkdir -p $(OUT) && cd embed && blood build embed $(FLAGS) --emit cdylib --emit-header ../$(OUT)/harness.h -o ../$@ | grep -v '^ok'; test -e ../$@

test:
	blood test

# Only for comparing: the walls with the Rust ones, and Code Mode's language with Node's.
bin/judge: FORCE
	@cd walls/judge && blood build harness.judge.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@
bin/script: FORCE
	@cd script/cli && blood build harness.script_cli.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

# A tour with a pretend model: no key, no cost, nothing leaves this machine.
demo: all
	@python3 demo/demo.py

# Everything there is to check, with a report at the end. `make evaluate QUICK=1` leaves out what is
# slow: breaking the core on purpose, and the comparison with the earlier systems.
evaluate:
	@python3 tools/evaluate.py $(if $(QUICK),--quick)

# A real host with this many agents, all of them on disk and each woken by itself: `make scale AGENTS=1000000`.
AGENTS ?= 10000
scale: $(OUT)/trial
	@TRIAL=$(abspath $(OUT)/trial) python3 tools/scale.py $(AGENTS) --out docs/scale-$(AGENTS).json $(if $(QUICK),--quick)

# What a model is shown under each way of putting a request together, and what that costs. No model, and
# no key. SPLIT=held has more questions, and SPLIT=final those that nothing was tuned on: only totals are shown.
SPLIT ?= dev
context-bench: $(OUT)/iq-ask
	@python3 iq/bench.py context --split $(SPLIT)

# The same with a small model on this machine, which is slow: over a minute for a question. IQ_MODELS is
# a folder outside the repository. `python3 iq/bench.py estimate` says what a paid model would cost.
MODEL ?= qwen3-4b
intelligence-bench: $(OUT)/iq-ask
	@python3 iq/bench.py minds --serve $(MODEL) --split $(SPLIT) $(ARGS)

# The system as it was before the scaling work, to compare with. It is built from its own commit.
baseline:
	@tools/baseline.sh

.PHONY: all small arm64 test demo evaluate scale baseline FORCE
