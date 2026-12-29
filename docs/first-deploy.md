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

**Later deploys:** steps 5 to 7, always the migrations first.

**If a deploy goes wrong:** `bunx wrangler rollback` brings back the previous version of the app. It doesn't touch the database. What is logged on the phones is safe either way.

## 2. Sign in and invite

**Install first, then sign in.** On an iPhone the installed app keeps its own data, separate from Safari, and a code works once.

1. On your phone, open the address and add it to the Home Screen: Share → Add to Home Screen in Safari, menu → Install app in Chrome. Open it from there.
2. On the computer, run `bun run owner-code`, then the command it prints. The code lasts 7 days.
3. On the phone: Settings → Backup and sync, type the code, Sign in.
4. For everybody else, and for your second phone: Settings → Backup and sync → People and phones.

### Does sign-in fit in 10 ms?

1. On the computer, run `bunx wrangler tail --format json` and leave it running.
2. Sign in on the second phone.
3. In the output, find the event for `/api/sign-in` and note its `cpuTime` in milliseconds. If the field isn't there, look at the Worker's logs in the Cloudflare dashboard.
4. Do the same for the first `/api/sync` after a workout.

| Request        | CPU time | Limit |
| -------------- | -------- | ----- |
| `/api/sign-in` |          | 10 ms |
| `/api/sync`    |          | 10 ms |

An `outcome` of `exceededCpu`, or error 1102 on the phone, means it didn't fit.

## 3. Phone checklist

Do it once on each phone. "iPhone" and "Android" mark the checks for only one of them.

### A full workout with no signal

| Check                                                                                                                                     | iPhone | Android |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------- |
| Turn on airplane mode, close the app, open it from the Home Screen: it opens                                                              |        |         |
| Make a routine with 3 exercises and start it with one tap                                                                                 |        |         |
| Mark 3 sets done, close the app completely, open it: the sets are there                                                                   |        |         |
| Finish the workout: it is in History, and Settings says changes are waiting                                                               |        |         |
| Turn the signal back on: Settings says "Everything is backed up"                                                                          |        |         |
| The other phone, signed in as the same person, shows the workout and the routine                                                          |        |         |
| With both phones in airplane mode, change a different set of that workout on each, then turn the signal on: both phones show both changes |        |         |
| Leave the app in the background overnight, then open it: everything is still there                                                        |        |         |

### Rest timer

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

| Check                                                                                      | iPhone | Android |
| ------------------------------------------------------------------------------------------ | ------ | ------- |
| Drag a sheet down with a finger: it follows, and closes                                    |        |         |
| Android: the back gesture closes an open sheet and stays on the screen                     | –      |         |
| Finish a workout and type its name: the keyboard doesn't cover the field or the button     |        |         |
| Change a past set with the keyboard open: the field and Save stay in reach                 |        |         |
| Tap a weight during a workout: the keyboard closes and the bottom bar is back in its place |        |         |
| The bottom bars sit above the phone's own bar                                              |        |         |
| Scroll a long list under the glass bar: it stays smooth and the text stays readable        |        |         |
| Drag along a progress chart: it shows the values, and the page still scrolls up and down   |        |         |
| iPhone: Reduce Transparency and Increase Contrast on: the bars turn solid                  |        | –       |
| iPhone: VoiceOver reads the chart's values and "Workout deleted."                          |        | –       |

## 4. gymdrn against Hevy

The target: opening, search and marking a set done take at most **half** of Hevy's time on the same phone.

**How to time it**

1. Use the same phone for both, charged, with no battery saver and other apps closed. Open each app once before starting.
2. Record the screen at 60 frames per second or more. On the iPhone, a second phone filming in slow motion is easier to count.
3. Step through the video frame by frame, and count from the first frame that shows the tap to the first frame that shows the result. On Android, "Show taps" in the developer options makes the tap visible.
4. Milliseconds = frames × 1000 ÷ frames per second. At 60 per second, one frame is 17 ms.
5. Do each one 5 times, alternating the apps, and write down the middle value.

**What to time**

- **Opening:** from the tap on the icon to the first screen you can use. Swipe the app away before each try.
- **Search:** from the last letter of "bench" to the list that matches it.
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

If Hevy answers within 2 or 3 frames, a video can't show half of that. Then note both numbers and check gymdrn's own limits instead: opens in under 1 second, taps under 100 ms, search under 50 ms per letter.

## Done

When all of this is filled in, close #9. The four-week trial starts on that day.
