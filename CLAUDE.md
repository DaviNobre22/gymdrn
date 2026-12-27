# gymdrn

- `/ship <task>` replaces `/bigfix` here: Neon orchestrates, Helium (or Sonnet 5.6) writes, a fresh Opus reviews. `/fix` stays the same.
- Speed is the product: Hevy is the app to beat. The README limits are enforced by `bun run perf`. Never raise one to make a check pass; ask me.
- A new runtime dependency needs its gzipped size in the PR and a reason not to write it ourselves.
- The screen reads and writes the phone's database only. Nothing on screen may wait for the network.
- Never lose a logged set: save on the phone before showing it as done, and make every sync write safe to repeat.
- No exercise photos, no scraped content: only the text and artwork cleared in the README.
- `bun run perf` tests the built app through `wrangler dev`; the service worker doesn't exist in `bun run dev`.
- `perf` runs in Chrome only. Changes to storage, the service worker or the rest timer also need a check on a real iPhone.
- Deploys are mine to run.
