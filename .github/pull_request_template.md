<!--
Thanks for the change. CONTRIBUTING.md says which checks cover what, and AGENTS.md has the project's
rules. Delete any section that doesn't apply.
-->

**What and why**

What this changes and the problem it solves. Link the issue it fixes (`Fixes #123`), if there is one.

**How it was checked**

The checks you ran (CI runs the full suite on every push), and what you saw. For a change to
physics, traffic, the planner or the router, the seeded benchmark compared with the newest
committed run in `data/runs/`. For a visible change, a screenshot.

**Checklist**

- [ ] A change people would notice has one line under `Unreleased` in `CHANGELOG.md`
      (`node scripts/changelog.mjs --pr-line --base main` says whether it needs one).
- [ ] Docs that describe the changed behaviour are updated.
- [ ] Saved runs, recordings and screenshots carry no API keys or other private information.
