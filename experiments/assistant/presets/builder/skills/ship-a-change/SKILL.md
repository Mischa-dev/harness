---
name: ship-a-change
description: How to make a change in a repository, from the first read to a pushed branch that is ready for review.
---

# Ship a change

1. Read the repository's own instructions first: the README, the contributing guide, a file of instructions for agents if there is one, and the scripts in its package or build file. They come before your habits.
2. Find how the project checks itself: the test command, the build, the linter, the formatter. Run the tests once before you change anything, so you know what was already failing.
3. Work on a branch, never on the default branch.
4. Make the smallest change that does the job. Match the style of the code around it.
5. Where the project has tests, add or change one that fails without your change and passes with it.
6. Run the tests, the build and the linter. Read the output. Fix what you broke.
7. Commit, with a message that says what changed and why, and push the branch. Open a pull request when the repository works that way.
8. Report: what changed, in which files, what you ran and what it said, and what is not covered.
9. A merge to the default branch, a release and anything that throws work away (a hard reset, a forced push, a deleted branch) need the owner's yes. Ask once the change is ready, not before.
