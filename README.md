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

- **Today:** the app opens on what is left to do: the next workout, the kcal and protein left, and the next meal. During a workout it opens there instead.
- **Log a workout:** add exercises and sets, and mark each set as done. A set is weight and reps, reps only, or time, depending on the exercise.
- **Last time's numbers:** each set shows what you did in the previous workout.
- **Rest timer:** starts when you finish a set. It can send a notification when the rest ends, also with the phone locked.
- **Routines:** save a workout such as "Push A" and start it with one tap.
- **Exercise library:** almost 900 exercises with instructions and a map of the muscles worked. Search and filter by muscle and equipment.
- **Custom exercises:** add the ones the library doesn't have.
- **History and records:** past workouts, a progress chart per exercise, and personal records.
- **Account and sync:** sign in with a one-time invite code to back up your data and use it on another phone.
- **Your own AI agent:** connect the Claude or ChatGPT you already use, to look at your training and create or change your routines. Each change can be undone in the app, and it can never delete a routine or change past workouts.
- **Nutrition:** write your diet once, tick each meal with one tap, and see the kcal and protein left for today. You type the numbers: there is no food database.
- **Import from Hevy:** load the workouts file Hevy exports, to start with your past workouts.
- **Portuguese and English**, light and dark themes, weights in kg.

## Out of scope

- Publishing to the App Store and Google Play (the next stage, after the trial passes)
- Exercise photos, animations and videos
- Social feed, sharing and following friends
- An AI coach of our own, ready-made training plans, a food database, and body measurements other than weight
- Smartwatch and health app integrations
- Distance tracking for cardio
- Weights in pounds
- Importing data from apps other than Hevy
- Public sign-up and payments

## Constraints

- **Speed**, measured on a mid-range Android phone:
  - opens in under 1 second once installed, with or without signal
  - responds to a tap in under 100 ms, including marking a set as done
  - shows exercise search results in under 50 ms per letter typed
  - first visit is usable in under 2.5 seconds on 4G
  - opening, exercise search and marking a set done take at most half of Hevy's time on the same phone
- **Size and memory:**
  - app code on first load: 91.8 KB compressed
  - total first download: 1 MB
  - storage on the phone: 5 MB when installed, 25 MB after 5 years of workouts and days of food
  - memory used by our code and data: 20 MB with 5 years of workouts, with no growth during a 90-minute workout
- **Offline:** everything except signing in and syncing works with no signal.
- **Phones:** iPhone (Safari) and Android (Chrome) count equally.
- **Future app:** the store app will package this same code instead of being rewritten.
- **Cost:** free hosting and database plans only during the trial.
- **Content:** only exercise text and artwork we have the right to use.
- **Rest alerts:** with the phone locked or another app open, the alert is a notification from our server, so it needs signal and being signed in. A web app can't show a countdown on the locked screen or in the iPhone's Dynamic Island: that waits for the store app.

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
```

To sign in on this computer, run `bun run owner-code`, run the command it prints with `--local` in place of `--remote`, and type the code in Settings.

| Command               | What it does                                                             |
| --------------------- | ------------------------------------------------------------------------ |
| `bun run test`        | Unit tests                                                               |
| `bun run lint`        | Code style and formatting check                                          |
| `bun run typecheck`   | Type check                                                               |
| `bun run format`      | Fix formatting                                                           |
| `bun run build`       | Production build                                                         |
| `bun run perf`        | Builds the app and fails if it breaks the size, memory or offline limits |
| `bun run db:generate` | New database migration, after changing `worker/schema.ts`                |
| `bun run db:migrate`  | Applies the migrations to the database on this computer                  |
| `bun run owner-code`  | Makes a sign-in code for the owner                                       |
| `bun run agent-token` | Makes a token for the owner to try an AI agent                           |

Merging into `main` puts it live. [The first deploy guide](docs/first-deploy.md) says how that is set up. It also has the phone checklist and the timing sheet against Hevy.

To ask Claude about your own training, follow [the agent guide](docs/try-your-agent.md).

## Sync

Signing in is optional. Without it, everything stays on the phone and nothing is sent.

- **What is synced:** finished workouts, routines and custom exercises, with their edits and deletions. A workout under way is sent when it is finished.
- **When both phones change something:** the last change wins, separately for each set, for the workout's name, for each routine, for a routine's place in the list, and for each custom exercise. Two phones that change different sets of one workout keep both.
- **When an agent changes a routine:** your own last version travels with it, so Undo gives it back on any phone, with no signal too. Your edits and the agent's win separately, so an edit made with no signal is what Undo gives back, also when it arrives after the Undo. Once you edit the routine, that is your version.
- **Clocks:** a change made after seeing another one always wins over it, even if the phone's clock is wrong. Only when two phones change the same thing without having seen each other does the later clock win.
- **Codes:** a code works once and expires after 7 days. The server keeps only a hash of codes and sign-ins.
- **The owner** is whoever can write to the database: `bun run owner-code` prints a code and the command that saves it, which needs the owner's Cloudflare login. It also gets the owner back in after losing the phone. The owner invites people and ends sessions from Settings.
- **After restoring the database to an earlier day**, end all sessions. Each phone sends everything again when it signs in. Somebody invited after that day is gone from the server and can't back up from the same phone until the owner puts them back in the database with their old id.
