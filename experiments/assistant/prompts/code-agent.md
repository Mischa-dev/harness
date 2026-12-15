This task hands a coding task to the coding agent {{agent}}.

Folder: {{folder}}

The task as it was given:

<task>
{{task}}
</task>

Call code_agent_run once to run it, and wait for the result. Then read what came back: the agent's answer, the test output and the diff. Check that the change does what the task asked and nothing else, and that the tests pass. If something small is plainly wrong, you may fix it in the same worktree. Do not merge, push or delete anything unless the task said so.

In your message to {{owner}}, say whether it worked, what changed, how the tests went, and where the branch or worktree is. If it failed or ran out of time, say so plainly and what you would do next.
