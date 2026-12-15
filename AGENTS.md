# Agent notes

**This is Rob's fork (`origin` = `bokehsec/vasta`), built for our own install.** Most of the work
here is our own build only; a few changes get offered to the original project (`upstream` =
`ariedotme/vasta`), and only when Rob decides so. Rob's instructions rule here: this file, his
global agent config, and the Vasta AI Docs (project page: `Vasta Contributions — Overview`).

**Nothing goes upstream without Rob's go-ahead on that exact submission, its text shown to him
first** — no issue, PR, comment, reaction or roadmap item on `ariedotme/vasta`, and no push to the
`upstream` remote. Approval for one submission doesn't cover the next. When unsure, ask Rob.

- **Upstream's own agent notes don't apply.** Branches cut from upstream's code (every branch
  meant for an upstream PR, and any branch not yet merged with ours) carry upstream's
  `AGENTS.md`, which says to file ideas as issues on their roadmap. Ignore it. The same goes for
  `CONTRIBUTING.md`, issue and PR templates and their GitHub workflow: they describe how *their*
  repo is run.
- **Write code their way.** Follow the maintainer's style, architecture and conventions; imitate
  the existing code.
- **A submission Rob approves:** concise and focused only on what we change; branched from
  `upstream/main`, pushed to `origin`, PR opened from there; one commit authored as `bokehsec`, no
  agent trailer; no changes to this file. Meet `CONTRIBUTING.md`'s checks (changelog entry,
  browser check for UI changes, docs) unless Rob says otherwise — he often skips "issue first".
- **Propose, don't ask (Rob, 2026-12-15).** In an issue or PR, state each design choice as one we
  made, with its reason ("Choices we made"), and close with the plan ("We'll open these as PRs in
  this order. Tell us if you'd like anything changed first."). No "Your call" list of open
  questions and no "Would you take PRs?": the maintainer can push back. Leave out a piece whose
  design isn't settled instead of asking him to design it.
- **Handoffs** live in `handoffs/` (gitignored, local to each checkout). Write a handoff there when
  work stops mid-way or a plan spans sessions (`handoffs/handoff-<topic>.md`), and read the
  relevant ones before picking a topic back up.
- **`setup/`** (gitignored) holds a checkout's own deploy files and scripts: compose files, deploy
  and release scripts, notes about one particular server. Nothing in the tracked tree may depend
  on it.
- **Deploying**: once work is done (checked, committed, pushed), deploy it to our live install
  without asking (Rob, 2026-11-19). Since 2026-12-08 it runs in pve10 LXC 132 (`ssh root@10.0.1.32`,
  stack `/opt/vasta`); the OrbStack copy on MacBook-Pro16 (`~/lab/vasta`) is a stopped fallback.
  Build on the Mac (`docker --context orbstack build -t vasta-local:<version>-<sha> .`), then
  `docker --context orbstack save <image> | ssh root@10.0.1.32 docker load`. Check what's live first,
  snapshot the database, keep a rollback; ask first only for something beyond a normal app update.
  Steps and rollback notes: `/opt/vasta/RUNBOOK.md` in the LXC, AI Docs (`Vasta evaluation`,
  `Vasta Contributions — Overview`).
- **`CHANGELOG.md`**: add what a change means for the people using Vasta under `## Unreleased`
  (Added, Changed, Fixed) in the same commit.
- **Differences from upstream are tracked** on the AI Docs page `Vasta — our differences from
  upstream (register)`. Update it in the same task as any change that adds a customization, drops
  one, or gets one accepted upstream; re-measure it at each upstream release. Where upstream has
  its own wording or code for the same thing, take upstream's (Rob, 2026-12-03).
- Ideas, bugs and tech debt for later go to Rob, or onto the `Vasta Contributions` pages in AI
  Docs (`vasta-docs`) — never into the upstream repo's tracker or roadmap. Not in a `TODO.md`.
