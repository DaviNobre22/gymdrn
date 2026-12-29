---

description: Feature, bug or speed work with Opus orchestrating, Helium or Sonnet writing, and a fresh Opus reviewing
argument-hint: <what to build, fix or make faster>
---

Task: $ARGUMENTS

**If you are not Claude Opus 5.6:** open one new thread with `create_threads` (provider `claudeAgent`, model `claude-opus-5-6`, effort high). Its prompt is `/ship` plus the task, and it works in this repo. Then give me the thread's link and stop.

Read `CLAUDE.md` and the limits in `README.md`, then follow `$HOME/.claude/commands/bigfix.md` with these differences.

## Who

| Role           | Here                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------- |
| Write the code | Same (Gemini Helium). Claude Sonnet 5.6 if Helium is unavailable or has failed twice          |
| Review         | One review: a fresh Claude Opus 5.6 through `delegate_task`, `role: "review"`                 |
| Second model   | None. For sign-in, sync or migrations, a second fresh Opus looks only for lost data and holes |

You never write the feature yourself. Wherever `bigfix.md` or `polish.md` says to implement or fix code here, send it to the writer through step 3 instead, must-fix items included, with Sonnet if Helium can't be used. If `delegate_task` is missing, stop and tell me. Never open `.env*`, `.dev.vars*` or key files.

The reviewer gets a new thread each time and is never told how the code was written.

## Steps

- **1, speed work:** measure first with a test in `e2e/` that shows the problem, seeded with 5 years of workouts when data is involved. No number, no optimisation.
- **3, the writer:** also forbid edits to `e2e/`, `.claude/` and config files, and any `wrangler` command except `wrangler dev`. Two writers at once only if they share no files.
- **4, the checks:** also diff `package.json` and `vite.config.ts` against the red commit, and run `bun run perf`. After two failed retries, tell me instead of implementing it.
- **5, the review:** one, as in the table. Review again if anything but a merge of `main` changed after it.
- **6, shipping:** put the `perf` numbers before and after in the PR. After an APPROVE, set `review` as in `autopilot.md`. Never merge (only `/autopilot` may) and never deploy.
