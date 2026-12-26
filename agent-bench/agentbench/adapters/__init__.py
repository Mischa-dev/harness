"""One file of the same shape for each harness. An adapter may only use what the makers document for programs, and it is told
nothing about the task but the message, as an owner would write it."""
from .base import Adapter
from . import ours, others, harness

ADAPTERS = {a.name: a for a in (ours.Minimal, harness.Harness, others.Pi, others.OpenCode, others.Codex, others.ClaudeCode, others.Hermes, others.OpenClaw)}
