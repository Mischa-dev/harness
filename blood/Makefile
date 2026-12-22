# Builds every program into bin/. `make small` builds them for size, which is how they are shipped.
export PATH := $(HOME)/.blood/bin:$(PATH)
PROGRAMS := tiny broker fake trial bench
FLAGS ?= --release

all: $(PROGRAMS:%=bin/%)
small:
	$(MAKE) FLAGS="--release --opt z --lto full" -B all

# Blood knows what changed, so make always asks it.
bin/%: FORCE
	@cd $* && blood build harness.$*.main $(FLAGS) -o ../bin/$* | grep -v '^ok'; test -x ../bin/$*

test:
	blood test

.PHONY: all small test FORCE
