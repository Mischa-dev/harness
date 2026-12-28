# Builds every program into bin/. `make small` builds them for size, which is how they are shipped.
# A build of Blood ends another one of the same folder that is still at it. So they go one after the other, whatever -j says.
.NOTPARALLEL:
# With the version that tools/get-blood.sh names, whichever one the machine has as its own.
export PATH := $(HOME)/.blood/toolchains/v$(shell sed -n 's/^version=//p' tools/get-blood.sh):$(PATH)
PROGRAMS := tiny broker fake trial bench exam chat web harness harness-part harness-keep harness-shelf harness-beside harness-prove harness-desk harness-agent harness-sign harness-reach
FLAGS ?= --release
OUT ?= bin
# What is built for size goes through a compiler that takes it further. docs/size.md says how.
ifneq ($(findstring --opt z,$(FLAGS)),)
export BLOOD_CC := $(CURDIR)/tools/small-clang
endif

all: $(PROGRAMS:%=$(OUT)/%) $(OUT)/sdk $(OUT)/shop $(OUT)/telegram $(OUT)/webhook $(OUT)/libharness.so
ifneq ($(findstring --opt z,$(FLAGS)),)
# No turn of a plain agent waits for these, so they are made smaller still, at the cost of some speed. The setting for that is in a
# copy of the compiler, because Blood keeps what it compiled for as long as the compiler is the same file.
RARE := $(addprefix $(OUT)/,chat web harness-part harness-keep harness-shelf harness-beside harness-desk harness-prove harness-agent harness-sign harness-reach telegram webhook)
$(RARE): export BLOOD_CC := $(abspath $(OUT))/.rare-clang
$(RARE): $(OUT)/.rare-clang
$(OUT)/.rare-clang: tools/small-clang
	@mkdir -p $(OUT) && sed 's/^rare=no$$/rare=yes/' $< > $@ && chmod +x $@
endif
small:
	$(MAKE) FLAGS="--release --opt z --lto full" -B all
# For ARM64 machines. Linking needs an ARM64 C library, such as Debian's gcc-aarch64-linux-gnu.
arm64:
	$(MAKE) OUT=bin/arm64 FLAGS="--release --opt z --lto full --target aarch64-linux-gnu" -B all

# An archive of each profile, with its checksum and licences, in dist/. `make archives PROFILES=minimal` makes one. Nothing is published.
# The programs are built in a new copy, so that the same source gives the same bytes. That takes some ten minutes.
PROFILES ?=
archives:
	@python3 profiles/archive.py $(PROFILES) --build $(if $(PROFILES),,--json $(OUT)/archives.json)
archives-arm64:
	@python3 profiles/archive.py $(PROFILES) --build --platform linux-arm64
# From one of them to a first answer, updates and out again, on a plain Ubuntu without anything. ARM=1 does it through qemu-user.
clean-machine:
	@python3 profiles/test.py clean $(if $(ARM),--arm64)

# Blood knows what changed, so make always asks it.
$(OUT)/%: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd $* && blood build harness.$*.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

# What `harness part new` copies: a first part in each language, with everything it needs beside it. And the examples.
$(OUT)/sdk: FORCE
	@rm -rf $@ && mkdir -p $(OUT) && cp -r sdk/new $@
	@cp sdk/typescript/harness.d.ts $@/js/ && cp sdk/typescript/* $@/node/ && cp sdk/python/harness_part.py $@/python/
	@cp sdk/python/harness_channel.py sdk/python/harness_model.py sdk/python/harness_rehearse.py $@/
	@cp sdk/python/harness_channel.py sdk/python/harness_rehearse.py $@/channel/ && cp sdk/python/harness_model.py sdk/python/harness_rehearse.py $@/model/
	@mkdir -p $@/rust/harness-part && cp -r sdk/rust/Cargo.toml sdk/rust/src $@/rust/harness-part/
	@cp -r sdk/examples $@/ && cp sdk/typescript/harness.d.ts $@/examples/js/
	@for e in $@/examples/python/*/; do cp sdk/python/harness_part.py $$e; done
	@for e in $@/examples/channel/*/; do cp sdk/python/harness_channel.py sdk/python/harness_rehearse.py $$e; done
	@for e in $@/examples/model/*/; do cp sdk/python/harness_model.py sdk/python/harness_rehearse.py $$e; done
	@for e in $@/examples/node/*/; do cp sdk/typescript/* $$e; done
	@for e in $@/examples/rust/*/; do cp -r $@/rust/harness-part $$e; done

# The program is called `harness`, and lives in `full`.
$(OUT)/harness: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd full && blood build harness.full.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

# A channel is a program of its own, so nothing of it is in the harness.
$(OUT)/telegram $(OUT)/webhook: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd channel/$(@F) && blood build harness.$(@F).main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

# Looks at the work of agents whose owner says what has to hold.
$(OUT)/harness-prove: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd prover && blood build harness.prover.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

# What `harness agent` starts.
$(OUT)/harness-agent: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd defs/cli && blood build harness.defs_cli.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

# All of a home in a browser. Whoever has no browser there doesn't need it.
$(OUT)/harness-desk: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd desk && blood build harness.desk.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

# What `harness part` starts.
$(OUT)/harness-part: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd parts/cli && blood build harness.parts_cli.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

# What `harness part` starts for shelves.
$(OUT)/harness-shelf: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd shelves && blood build harness.shelves.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

# What looks after channels and models that somebody packed. `harness` starts it in a home that has one.
$(OUT)/harness-beside: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd beside && blood build harness.beside.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

# Gets keys by a sign-in. `harness sign` starts it, and `harness` in a home that has such a key.
$(OUT)/harness-reach: FORCE
	@rm -f $@ && cd reach/cli && blood build harness.reach_cli.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@
$(OUT)/harness-sign: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd signin && blood build harness.signin.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

$(OUT)/harness-keep: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd keep && blood build harness.keep.main $(FLAGS) -o ../$@ | grep -v '^ok'; test -x ../$@

$(OUT)/shop: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd examples/shop && blood build harness.shop.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

$(OUT)/iq-ask: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd iq/ask && blood build harness.iq.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

$(OUT)/weeks: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd weeks/live && blood build harness.weeks.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

$(OUT)/store-bench: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd store/bench && blood build harness.store_bench.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

$(OUT)/yard: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd tools/gate/yard && blood build harness.yard.main $(FLAGS) -o ../../../$@ | grep -v '^ok'; test -x ../../../$@

# `harness hook` and `harness page` are the same as these. `page` by itself is for other assistants.
# make bin/hook bin/page

# For programs in other languages, with its C header beside it.
$(OUT)/libharness.so: FORCE
	@rm -f $@ && mkdir -p $(OUT) && cd embed && blood build embed $(FLAGS) --emit cdylib --emit-header ../$(OUT)/harness.h -o ../$@ | grep -v '^ok'; test -e ../$@

test:
	blood test

# Whether the proofs hold, and are about the core as it is. proofs/get-tools.sh gets Lean first. No program needs it.
.PHONY: proofs assure assure-heavy
proofs:
	python3 proofs/check.py --all

# Whether each program still does the same after tools/small-clang changed its code. proofs/small/get-z3.sh gets Z3 first.
.PHONY: rewriting
rewriting:
	python3 proofs/small/check.py --all --broken
# Holds everything that proofs/ledger.json claims: what is quick for every change, or all of it. The second also breaks
# models and programs on purpose, and writes down what the files were, so the first can say when it has to run again.
assure:
	@python3 proofs/test_assure.py && python3 proofs/assure.py
assure-heavy: small-now
	@python3 proofs/test_assure.py && python3 proofs/assure.py --heavy

# The parts of it by themselves. `conformance`: the real core beside the models, in random lives and every short order of events.
# `explore`: every order of events up to the depths that the tests name, and all states of the closed worlds. It says how many it
# saw, and fails if it was cut off. `controls`: the models, the list and its gate broken on purpose, and each has to be noticed.
# `mutants`: the programs broken on purpose, `WORDS="yes twice"` for some of them. `faults`: kills, a full disk, lost power.
.PHONY: conformance explore controls mutants faults
conformance:
	@python3 proofs/check.py
explore:
	@BLOOD_NO_VERDICT_CACHE=1 blood test core --timeout=3600 && BLOOD_NO_VERDICT_CACHE=1 blood test proofs/traces --timeout=3600
controls:
	@python3 proofs/check.py --broken && python3 proofs/test_assure.py
mutants: small-now
	@python3 tools/mutants.py $(WORDS)
faults: small-now
	@blood test agent --timeout=1800 && blood test store --timeout=1800
	@HARNESS_BIN=$(abspath bin/small) CRASH_RUNS=$(RUNS) python3 full/e2e.py "kill or crash or disk"

# Only for comparing: the walls with the Rust ones, and Code Mode's language with Node's.
bin/judge: FORCE
	@rm -f $@ && cd walls/judge && blood build harness.judge.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@
bin/script: FORCE
	@rm -f $@ && cd script/cli && blood build harness.script_cli.main $(FLAGS) -o ../../$@ | grep -v '^ok'; test -x ../../$@

# A tour with a pretend model: no key, no cost, nothing leaves this machine.
demo: all
	@python3 demo/demo.py

# Everything there is to check, with a report at the end. `make evaluate QUICK=1` leaves out what is
# slow: breaking the core on purpose, and the comparison with the earlier systems.
evaluate:
	@python3 tools/evaluate.py $(if $(QUICK),--quick)

# A real host with this many agents, all of them on disk and each woken by itself: `make scale AGENTS=1000000`.
AGENTS ?= 10000
scale: small-now
	@TRIAL=$(abspath bin/small/trial) python3 tools/scale.py $(AGENTS) --out docs/scale-$(AGENTS).json $(if $(QUICK),--quick)

# What a model is shown under each way of putting a request together, and what that costs. No model, and
# no key. SPLIT=held has more questions, and SPLIT=final those that nothing was tuned on: only totals are shown.
SPLIT ?= dev
context-bench: $(OUT)/iq-ask
	@python3 iq/bench.py context --split $(SPLIT)

# The search alone, on long talks that aren't ours: DATA=FILE, which `python3 iq/locomo.py --fetch FOLDER` gets. They may not be used
# commercially, so they aren't here. The first three lives are for trying things.
locomo: $(OUT)/iq-ask
	@IQ_ASK=$(abspath $(OUT))/iq-ask python3 iq/locomo.py $(DATA) --lives 3,4,5,6,7,8,9 --out docs/locomo.json

# The same with a small model on this machine, which is slow: over a minute for a question. IQ_MODELS is
# a folder outside the repository. `python3 iq/bench.py estimate` says what a paid model would cost.
MODEL ?= qwen3-4b
intelligence-bench: $(OUT)/iq-ask
	@python3 iq/bench.py minds --serve $(MODEL) --split $(SPLIT) $(ARGS)

# The harness and the version it started from, timed in turns. The machine should do nothing else.
benchmark: small-now
	@test -x bin/baseline/blood/bin/small/harness || tools/baseline.sh
	@python3 tools/speed.py --rounds $(or $(ROUNDS),5)
small-now:
	@+$(MAKE) -B all bin/small/yard OUT=bin/small FLAGS="--release --opt z --lto full"

# Fails when anything costs more than its budget allows, against the fixed baseline and the last accepted
# numbers. `ARGS=--exact` counts instructions, bytes and calls only, so it can run on a busy machine.
gate:
	@python3 tools/gate.py $(ARGS)

# The same measurements for this harness, the earlier ones and nib, as far as each can be built here.
compare: small-now
	@python3 tools/versus.py $(ARGS)

# Kills at random moments, a crowd with floods, bursts, clock changes and full tables, and the store,
# walls and lookup against random input. Longer with RUNS=100.
RUNS ?= 24
stress: all
	@blood test --release
	@CRASH_RUNS=$(RUNS) python3 full/e2e.py
	@TRIAL=$(abspath $(OUT)/trial) python3 tools/scale.py 20000 --out bin/stress.json

# One page with every result, from the files in docs/. It measures nothing.
report:
	@python3 tools/report.py
	@python3 tools/report.py --phase

# The system as it was before the scaling work, to compare with. It is built from its own commit.
baseline:
	@tools/baseline.sh

.PHONY: all small arm64 archives archives-arm64 clean-machine test demo evaluate scale baseline benchmark gate small-now compare stress report context-bench intelligence-bench FORCE
