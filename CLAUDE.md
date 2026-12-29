# gymdrn

- `/ship <task>` is `/bigfix` with this repo's differences, listed in `.claude/commands/ship.md`. Use it instead of `/bigfix`. `/fix` stays the same.
- `/autopilot` works through the issues alone and may merge once its gate passes. `main` also needs a `review` status on the exact commit; only `gate.ps1` sets it, as `.claude/commands/autopilot.md` says. For a `/fix` PR, a fresh `reviewer` subagent's APPROVE is the gate: save its review, run `gate.ps1 -NoWriter`, and I merge.
- Speed is the product: Hevy is the app to beat. `bun run perf` enforces first-load code, first download, storage, heap and offline opening; the PR that adds a feature adds the test for its README limit. Never raise one to make a check pass; ask me.
- A new runtime dependency needs its gzipped size in the PR and a reason not to write it ourselves.
- The screen reads and writes the phone's database only. Nothing on screen may wait for the network.
- Never lose a logged set: save on the phone before showing it as done, and make every sync write safe to repeat.
- No exercise photos, no scraped content: exercise text comes from `yuhonas/free-exercise-db` (EN) and `gugeldev/exercicios-bd-ptbr` (PT). Ask before adding another source.
- `bun run perf` tests the built app through `wrangler dev`; the service worker doesn't exist in `bun run dev`.
- `perf` runs in Chrome only. Changes to storage, the service worker or the rest timer also need a check on a real iPhone.
- Merging into `main` puts it live: Cloudflare applies the migrations, then deploys. Never run the `go-live` script or a remote `wrangler` command yourself.
- A migration must also work with the version already live, because a rollback doesn't undo it. I merge every PR that has one, also under `/autopilot`.
