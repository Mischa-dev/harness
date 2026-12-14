// Keep the test service and its SQLite files independent of the Pi installation.
process.env.PORT ??= '7432'
process.env.PERSONAL_DATA = process.env.HARNESS_CODEX_DATA ?? 'data'
