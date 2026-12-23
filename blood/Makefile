# Builds every program into bin/. `make small` builds them for size, which is how they are shipped.
export PATH := $(HOME)/.blood/bin:$(PATH)
PROGRAMS := tiny broker fake trial bench hook harness
FLAGS ?= --release

all: $(PROGRAMS:%=bin/%)
small:
	$(MAKE) FLAGS="--release --opt z --lto full" -B all

# Blood knows what changed, so make always asks it.
bin/%: FORCE
	@cd $* && blood build harness.$*.main $(FLAGS) -o ../bin/$* | grep -v '^ok'; test -x ../bin/$*

# The program is called `harness`, and lives in `full`.
bin/harness: FORCE
	@cd full && blood build harness.full.main $(FLAGS) -o ../bin/harness | grep -v '^ok'; test -x ../bin/harness

test:
	blood test

.PHONY: all small test FORCE
