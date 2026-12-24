#!/bin/sh
# A part is what is in its folder. So the program goes next to part.json, and `target` stays out.
cd "$(dirname "$0")" && cargo build --release && cp "${CARGO_TARGET_DIR:-target}/release/budget" budget
