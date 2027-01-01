---

name: project-goals
description: What success is for gymdrn, in numbers. Read it before you plan a feature or speed work, choose between two tasks, or decide if a result is good enough.
---

# Project goals

Values are from 2026-12-29, commit `5dce936`. A goal isn't a gate: bug fixes, security and upkeep ship without moving a number.

## The project: the trial passes

- **Target:** 4 weeks in a row with every real workout logged here, on iPhone and Android, and 0 logged sets lost.
- **Measure:** each week, compare the workouts in History on each phone with the ones really done. Any missing set counts as lost.
- **Today:** `not measured`. Missing: the phone checks in #9; the trial starts the day #9 closes. **So:** what blocks #9 or a real workout comes before new features.

## Speed: half of Hevy's time

- **Target:** opening, exercise search and marking a set done each take at most 50% of Hevy's time on the same phone.
- **Measure:** `docs/first-deploy.md`, part 4: film both apps, 5 tries each, compare the middle values. **Today:** `not measured`. Missing: the two empty tables there, one per phone. **So:** speed work goes to the action furthest above 50%, not to the easiest one. Chrome's times below don't prove this goal.

## Server: fits the free plan

- **Target:** the highest `cpuTime` of `/api/sign-in` and `/api/sync` is under 10 ms, and no `exceededCpu`.
- **Measure:** `docs/first-deploy.md`, "Does sign-in fit in 10 ms?". The owner runs it, because it reads the live server. **Today:** `not measured`. Missing: that table. **So:** if it fails, sync sends fewer records at a time before anyone pays for a plan.

## What must not get worse

Build with `bun run build`, then run `node node_modules/@playwright/test/cli.js test <file>`, one at a time. `bun run perf` runs them all, and the README has every limit. From one PC, with Chrome slowed 4 times; CI's `perf` job is steadier, but the syncing row is close to its limit there too. First-load code is what Today needs: the Workout screen's own code comes 3 seconds after a first opening. A feature on the first screen trims first, then asks for more.

| What                        | File in `e2e/`        | Today                       | Limit           |
| --------------------------- | --------------------- | --------------------------- | --------------- |
| First-load code             | `budgets.e2e.ts`      | 86.5 KB (2027-01-01)         | 91.8 KB         |
| First download              | `budgets.e2e.ts`      | 465 KB                      | 1 MB            |
| Opening with no signal      | `budgets.e2e.ts`      | 268-316 ms                  | 1 s             |
| 5 years: storage, memory    | `database.e2e.ts`     | 13.8 MB, 2.7 MB             | 25 MB, 20 MB    |
| Search, per letter          | `library.e2e.ts`      | 8-28 ms                     | 50 ms           |
| Opening the exercise list   | `add-exercise.e2e.ts` | 151-168 ms (middle)         | 250 ms (middle) |
| Adding the one tapped       | `add-exercise.e2e.ts` | 195-239 ms (middle)         | 350 ms (middle) |
| Marking a set done, alone   | `workout.e2e.ts`      | 54-78 ms                    | 100 ms          |
| Marking a set done, syncing | `sync.e2e.ts`         | 42-168 ms, middle 78 and 80 | 100 ms (middle) |
