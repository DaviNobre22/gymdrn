# First deploy and trial check

For issue #9. Do the parts in order: deploy, sign-in, one full workout on each phone, then the timing against Hevy. Write what fails in the issue.

## 1. Deploy

You need a Cloudflare account on the free plan, and `main` with everything merged.

1. `git switch main`, `git pull`, `bun install`
2. `bunx wrangler login`
3. `bunx wrangler d1 create gymdrn`. If it offers to add the database to the config file, answer **no**: the entry is already there, and yes could add a second one.
4. Put the `database_id` it printed in the `d1_databases` entry of `wrangler.jsonc`. It isn't a secret, so commit it too, through a PR like any change to `main`. The deploy doesn't need to wait for that.
5. `bunx wrangler d1 migrations apply gymdrn --remote`
6. `bun run build`
7. `bunx wrangler deploy`. The first time it may ask for a workers.dev name. It ends with the app's address.
8. Open `<address>/api/health`. It must answer `{"ok":true}`.

### Automatic deploys

Once this is set up, every merge into `main` goes live by itself. `main` only takes PRs with every check green, so there is nothing left to run by hand. Cloudflare builds the app, applies new migrations, and only then puts the new version live. If a step fails, it stops there and the version that is live stays. Migrations that were already applied stay too.

**The token.** The one Cloudflare makes by itself can't change the database. It must be a **user** token: in December 2026, builds didn't take account tokens (Manage account → Account API tokens, starting with `cfat_`).

1. In Cloudflare: My Profile → API Tokens → Create Token → the **Edit Cloudflare Workers** template.
2. Add the permission **Account → D1 → Edit**. Limit it to your account (and, for zones, to all zones of that account), and create it. It is only needed in the next part: don't save it anywhere else or paste it in a chat.

**The link.**

1. Workers & Pages → **gymdrn** → Settings → Builds → Connect. Choose GitHub and give access to **this repository only**.
2. Fill in:

| Setting           | Value                                                 |
| ----------------- | ----------------------------------------------------- |
| Production branch | `main`                                                |
| Build command     | `bun run build`                                       |
| Deploy command    | `bun run go-live`                                     |
| API token         | the one you made above                                |
| Preview builds    | **off**: a PR must never run with access to live data |

Preview builds are the **Enable Preview Builds** box, under Branch control. The `go-live` script is only for Cloudflare.

3. Merge any PR, or start a build there. It should end green, Deployments must show a new version from that commit, and `<address>/api/health` must answer `{"ok":true}`.

**By hand**, if Cloudflare's builds are down: step 1 of the first deploy, then steps 5 to 7, always the migrations first.

**If a deploy goes wrong:** Workers & Pages → gymdrn → Deployments → the version before → Rollback, or `bunx wrangler rollback`. It doesn't touch the database, so migrations stay applied. Then revert the PR on GitHub, or the next merge brings the problem back. Never remove the file of a migration that was applied: undo it with a new one. What is logged on the phones is safe either way.

## 2. Sign in and invite

**Install first, then sign in.** On an iPhone the installed app keeps its own data, separate from Safari, and a code works once.

1. On your phone, open the address and add it to the Home Screen: Share → Add to Home Screen in Safari, menu → Install app in Chrome. Open it from there.
2. On the computer, run `bun run owner-code`, then the command it prints. The code lasts 7 days.
3. On the phone: Settings → Backup and sync, type the code, Sign in.
4. For other people: Settings → Backup and sync → People and phones → Invite someone.
5. For your own second phone: do the check below first, because it needs that sign-in. Use **Code for another phone** under your own name. Inviting yourself would make a second person, with separate workouts.

### Does sign-in fit in 10 ms?

1. On the computer, run `bunx wrangler tail --format json` and leave it running until the workout in part 3 is backed up.
2. Sign in on the second phone.
3. In the output, find the event for `/api/sign-in` and note its `cpuTime` in milliseconds. If the field isn't there, look at the Worker's logs in the Cloudflare dashboard.
4. Do the same for `/api/sync` after a workout. Look again when a phone that already has weeks of workouts signs in, and note the highest value: it uploads everything, up to 30 records at a time, and that is the heaviest case. Signing out and in again does the same, but needs a new code.

| Request        | CPU time | Limit |
| -------------- | -------- | ----- |
| `/api/sign-in` |          | 10 ms |
| `/api/sync`    |          | 10 ms |

An `outcome` of `exceededCpu` in that output is the proof that it didn't fit. The phone only shows a general message ("Something went wrong on the server" when signing in, "Couldn’t reach the server" when syncing), which has other causes too.

## 3. Phone checklist

Do it once on each phone. "iPhone" and "Android" mark the checks for only one of them.

The guide uses the English texts: set Settings → Language to English while you check.

### A full workout with no signal

"No signal" means airplane mode **and** Wi-Fi off. A phone looks for news when the app opens, is shown again or gets its signal back, not all the time.

| Check                                                                                                                                                                                                                               | iPhone | Android |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------- |
| Turn the signal off, close the app, open it from the Home Screen: it opens                                                                                                                                                          |        |         |
| Make a routine with 3 exercises and start it with one tap                                                                                                                                                                           |        |         |
| Mark 3 sets done, close the app completely, open it: the sets are there                                                                                                                                                             |        |         |
| Finish the workout: it is in History, and Settings says changes are waiting                                                                                                                                                         |        |         |
| Turn the signal back on: Settings → Backup and sync says "Everything is backed up"                                                                                                                                                  |        |         |
| On the other phone, signed in as the same person, leave the app and come back: the workout and the routine are there                                                                                                                |        |         |
| With no signal on both phones, change a different set of that workout on each. Turn the signal on, wait for "Everything is backed up" on both, tap "Back up now" on both, and open the workout again: both phones show both changes |        |         |
| With signal, finish a short workout and go to the Home Screen at once. Leave the other phone's app and come back: the workout is there                                                                                              |        |         |
| Leave the app in the background overnight, then open it: everything is still there                                                                                                                                                  |        |         |

### Rest timer

First set the rest to 1:00 in Settings, and the phone's own auto-lock to 2 minutes or more. Otherwise the phone locks before the rest ends, and a locked phone gets no alert.

| Check                                                                                     | iPhone | Android |
| ----------------------------------------------------------------------------------------- | ------ | ------- |
| Mark a set done, lock the phone for 30 s, unlock: the time left is right                  |        |         |
| Close the app for 30 s during a rest, open it: the time left is right                     |        |         |
| Wait for the end with the app open and the sound on: two beeps                            |        |         |
| Lock, unlock, tap once, wait for the end: it still beeps                                  |        |         |
| Play music and wait for the end: the music goes on                                        |        |         |
| Android: it vibrates at the end                                                           | –      |         |
| iPhone: silent switch on. Probably no sound, only the screen. Note what happens           |        | –       |
| Let the rest end with the screen locked. An alert is not expected here; note what happens |        |         |

### Touch and screen

First finish three short test workouts with the same exercise and different weights: the chart needs more than one point.

| Check                                                                                                             | iPhone | Android |
| ----------------------------------------------------------------------------------------------------------------- | ------ | ------- |
| Drag a sheet down with a finger: it follows, and closes                                                           |        |         |
| Close a sheet by tapping outside it: it slides down smoothly                                                      |        |         |
| Android: the back gesture closes an open sheet and stays on the screen                                            | –      |         |
| Finish a workout and type its name: the keyboard doesn't cover the field or the button                            |        |         |
| Change a past set with the keyboard open: the field and Save stay in reach                                        |        |         |
| Tap a weight during a workout, then close the keyboard: the bottom bar is back in its place                       |        |         |
| The bottom bars sit above the phone's own bar                                                                     |        |         |
| Scroll a long list under the glass bar: it stays smooth and the text stays readable                               |        |         |
| Drag along a progress chart: it shows the values, and the page still scrolls up and down                          |        |         |
| iPhone: turn on only Increase Contrast: the bars turn solid                                                       |        | –       |
| iPhone: turn on only Reduce Transparency: the bars turn solid. Safari may not support this one; note what happens |        | –       |
| iPhone: VoiceOver reads the chart's values, and "Workout deleted." after deleting one of the test workouts        |        | –       |

## 4. gymdrn against Hevy

The target: opening, search and marking a set done take at most **half** of Hevy's time on the same phone.

**How to time it**

1. Use the same phone for both, charged, with no battery saver and other apps closed. Open each app once before starting. Use the same signal for both, and have no workout under way when you time opening. Write down how much history each app has: years in Hevy against almost nothing here favours gymdrn.
2. Record the screen at 60 frames per second or more. On the iPhone, a second phone filming in slow motion is easier to count.
3. Step through the video frame by frame, and count from the first frame that shows the tap to the first frame that shows the result. On Android, "Show taps" in the developer options makes the tap visible.
4. Milliseconds = frames × 1000 ÷ frames per second. At 60 per second, one frame is 17 ms. For slow motion, use the speed it was recorded at, such as 240, not the speed it plays at.
5. Do each one 5 times, alternating the apps, and write down the middle value.

**What to time**

- **Opening:** from the tap on the icon to the first screen you can use. Swipe the app away before each try.
- **Search:** open the exercise list and let it load first. Then from the last letter of "bench" to the list that matches it.
- **Set done:** from the tap to the set shown as done.

| iPhone, model: | Hevy: 5 tries | Middle | gymdrn: 5 tries | Middle | At most half? |
| -------------- | ------------- | ------ | --------------- | ------ | ------------- |
| Opening        |               |        |                 |        |               |
| Search         |               |        |                 |        |               |
| Set done       |               |        |                 |        |               |

| Android, model: | Hevy: 5 tries | Middle | gymdrn: 5 tries | Middle | At most half? |
| --------------- | ------------- | ------ | --------------- | ------ | ------------- |
| Opening         |               |        |                 |        |               |
| Search          |               |        |                 |        |               |
| Set done        |               |        |                 |        |               |

If Hevy answers within 2 or 3 frames, film in slow motion to tell the two apart. If that still can't show half, note both numbers and check gymdrn's own limits: opens in under 1 second, taps under 100 ms, search under 50 ms per letter. That isn't the same target, so whether it is enough is your decision.

## Done

When all of this is filled in, close #9. The four-week trial starts on that day.
