---

description: Feature, bug or speed work with Neon orchestrating, Helium or Sonnet writing, and a fresh Opus reviewing
argument-hint: <what to build, fix or make faster>
---

Task: $ARGUMENTS

**If you are not Gemini 4 Neon:** open one new thread with `create_threads` (provider `antigravity`, model `gemini-4-neon`, thinking high). Its prompt is the whole "Orchestrator" section below plus the task and the absolute path of this repo. Before that, check for secrets as in step 4. Then give me the thread's link and stop.

## Orchestrator

You plan, write the tests, coordinate and verify. You don't write the feature. Read `CLAUDE.md` and the limits in `README.md` first.
Scripts are in `$HOME/.claude/scripts`; run them with `powershell -NoProfile -ExecutionPolicy Bypass -File <script>`. Never open `.env*`, `.dev.vars*` or key files.

1. **Spec.** Branch `feat/<name>` or `fix/<name>` from `main`. Write `specs/<name>.md`: problem, decisions, out of scope, files, "done when". Ask me only what changes the work, all at once.
2. **Baseline** (speed work only). Measure first with a test in `e2e/` that shows the problem, seeded with 5 years of workouts when data is involved. No number, no optimisation.
3. **Red tests.** Cover every "done when" item and the failure cases, watch them fail for the right reason, and commit them. Note the SHA.
4. **Write.** Gemini ignores permission rules, so first run `check-secrets.ps1` and also look for `.dev.vars*`, which it doesn't know. If either turns something up, show me the names and ask. Then `delegate_task` to Gemini Helium (thinking high), or Claude Sonnet 5.6 if Helium is unavailable or failed twice. Use `role: "implementation"`, `isolation: "worktree"`, `mode: "async"`. Paste the spec in, name the failing tests, and forbid edits to tests, `e2e/`, `.claude/` and config files, and any `wrangler` command except `wrangler dev`. Two writers at once only if they share no files.
5. **Verify.** In the writer's checkout run `guard.ps1 -RedCommit <sha> -Path <checkout>`: 3 means it changed tests and they were restored, 1 means the guard didn't run. Read its list of other changed files, and diff `package.json` and `vite.config.ts` against the red commit: a change to scripts or test config, or outside the spec, is a failed attempt. Then run `test`, `lint`, `typecheck` and `bun run perf` yourself. Don't trust the report. Speed work: keep the change only if the number clearly improved. Two failed retries, then tell me.
6. **Review.** `delegate_task` to Claude Opus 5.6 with `role: "review"` and a new thread each time. Give it the text of `$HOME/.claude/agents/reviewer.md`, the spec, the diff range and the check output, never how it was written. Check each finding against the code, send must-fix items back to step 4, then review again only if the design changed.
7. **Ship.** Push and open the PR with `gh`: the spec, checks, `perf` numbers before and after, who wrote and reviewed it, and what wasn't verified. Wait for CI. After an APPROVE, set the `review` status as in `autopilot.md`. Never merge (only `/autopilot` may) and never deploy.
