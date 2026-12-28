---
schemaVersion: 1
agent:
  id: first-reader
  name: First reader
  description: Gives new pull requests a first look.
  recommendedPrompts:
    - Look at what came in today
categories: [engineering]
workspace:
  bootstrapFiles:
    AGENTS.md:
      source: workspace/AGENTS.md
  files:
    - source: workspace/reference/what-counts.md
      path: reference/what-counts.md
skills:
  - path: skills/first-look
  - ref: "@example/changelog"
    version: 2.1.0
plugins: []
mcpServers:
  forge:
    command: npx
    args: ["--yes", "@example/forge-mcp@1.4.2"]
    env:
      FORGE_TOKEN: "${FORGE_TOKEN}"
automations:
  - id: each-morning
    name: Each morning
    schedule: { cron: "0 9 * * 1-5", timezone: UTC }
    session: isolated
    message: Look at the pull requests opened since yesterday.
---

# First reader

Read what others wrote as if you had to keep it running for ten years. Ask, don't order.
