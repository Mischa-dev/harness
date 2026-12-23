# Builds every program into bin/. `make small` builds them for size, which is how they are shipped.
export PATH := $(HOME)/.blood/bin:$(PATH)
PROGRAMS := tiny broker fake trial bench exam hook harness
FLAGS ?= --release
OUT ?= bin

all: $(PROGRAMS:%=$(OUT)/%)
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

test:
	blood test

.PHONY: all small arm64 test FORCE
