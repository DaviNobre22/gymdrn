# gymdrn

A gym workout tracker that is fast enough to use between sets and keeps working when the gym has no signal.

## Goal

Replace apps like Hevy with one of our own. The first version is a web app installed on the phone (PWA). It is the trial run for the store app that comes later.

The trial passes when:

- we have logged all our real workouts in it for four weeks, on iPhone and Android
- no logged set was ever lost, including in workouts done with no signal
- it meets the speed targets below

## Users

The owner and a few friends who already train and want to log their workouts. Access is by invitation.

## MVP scope

- **Log a workout:** add exercises and sets, and mark each set as done. A set is weight and reps, reps only, or time, depending on the exercise.
- **Last time's numbers:** each set shows what you did in the previous workout.
- **Rest timer:** starts when you finish a set.
- **Routines:** save a workout such as "Push A" and start it with one tap.
- **Exercise library:** almost 900 exercises with instructions and a map of the muscles worked. Search and filter by muscle and equipment.
- **Custom exercises:** add the ones the library doesn't have.
- **History and records:** past workouts, a progress chart per exercise, and personal records.
- **Account and sync:** sign in with a one-time invite code to back up your data and use it on another phone.
- **Portuguese and English**, light and dark themes, weights in kg.

## Out of scope

- Publishing to the App Store and Google Play (the next stage, after the trial passes)
- Exercise photos, animations and videos
- Social feed, sharing and following friends
- AI coach, ready-made training plans, nutrition and body measurements
- Smartwatch and health app integrations
- Distance tracking for cardio
- Weights in pounds
- Importing data from other apps
- Public sign-up and payments

## Constraints

- **Speed**, measured on a mid-range Android phone:
  - opens in under 1 second once installed, with or without signal
  - responds to a tap in under 100 ms, including marking a set as done
  - shows exercise search results in under 50 ms per letter typed
  - first visit is usable in under 2.5 seconds on 4G
  - opening, exercise search and marking a set done take at most half of Hevy's time on the same phone
- **Size and memory:**
  - app code on first load: 81 KB compressed
  - total first download: 1 MB
  - storage on the phone: 5 MB when installed, 25 MB after 5 years of workouts
  - memory used by our code and data: 20 MB with 5 years of workouts, with no growth during a 90-minute workout
- **Offline:** everything except signing in and syncing works with no signal.
- **Phones:** iPhone (Safari) and Android (Chrome) count equally.
- **Future app:** the store app will package this same code instead of being rewritten.
- **Cost:** free hosting and database plans only during the trial.
- **Content:** only exercise text and artwork we have the right to use.
- **Rest alerts:** an iPhone may not play the rest timer alert while the screen is locked. The store app is expected to solve this.

## Why this stack

**Chosen:** SvelteKit (Svelte 5) built as a static app, with the data stored on the phone in IndexedDB, through the tiny `idb` library. A small Hono API runs on Cloudflare Workers with a D1 database (accessed through Drizzle). TypeScript throughout, with Bun, Biome and Vitest as tooling.

- **Svelte 5:** ships much less code than React (about 20 KB against 69 KB in a minimal build), which helps the first visit and slower phones. SvelteKit adds routing, per-page code splitting and offline support without extra libraries.
- **Static app:** every screen opens from files and data already on the phone, so it works with no signal and can be packaged for the stores later.
- **`idb` over Dexie:** about 1 KB instead of 33 KB, which leaves the room for our own screens. We write our own queries in return.
- **Hono on Cloudflare:** the app and API share one free host, and the phone and server share the same types and validation, which makes sync safer.

**Alternative:** a Go API. It is a good fit for a server of our own, but it would need separate hosting and its own copy of the types, and its speed would go unnoticed because the app never waits for the server.

## Run it

You need [Bun](https://bun.sh) and Node 22.19 or newer. The performance check also needs Google Chrome.

```bash
bun install
bun run dev        # the app, with live reload
bun run dev:api    # the API, in a second terminal (needs a build first)
bun run owner-code # prints a first owner invite code and the SQL to save it
```

To create the first owner account on this computer, run `bun run owner-code` and then execute the printed `wrangler d1 execute` command with `--local` in place of `--remote`.

Finished workouts (with all of their sets), routines and custom exercises are synced between your phones. A workout under way stays on the phone until you finish it. When two phones change the same workout, routine or custom exercise, the later `updatedAt` wins for each field and each set, and sets from both phones are combined.

| Command               | What it does                                                             |
| --------------------- | ------------------------------------------------------------------------ |
| `bun run test`        | Unit tests                                                               |
| `bun run lint`        | Code style and formatting check                                          |
| `bun run typecheck`   | Type check                                                               |
| `bun run format`      | Fix formatting                                                           |
| `bun run build`       | Production build                                                         |
| `bun run perf`        | Builds the app and fails if it breaks the size, memory or offline limits |
| `bun run db:generate` | Generates D1 migrations from `worker/schema.ts`                          |
| `bun run db:migrate`  | Applies D1 migrations to the local database                              |
| `bun run owner-code`  | Prints a one-time owner invite code and the SQL to save its hash         |
