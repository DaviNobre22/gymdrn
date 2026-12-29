---

name: design-principles
description: How the owner of gymdrn chooses between two good options. Read it before you design a feature or screen, or when a choice isn't settled by the issue, README or CLAUDE.md.
---

# Design principles

Taken from what the owner decided up to 2026-12-29. The project is days old, so most rest on one or two decisions. When two principles disagree, ask.

1. **Pick what feels faster on the phone, even if it is less familiar or costs some download.** Keep the code small, trim first, and ask for a higher limit only when a feature or a smoother feel needs it.
   - Gives up: well-known libraries, and size limits that never move.
   - Behind it: Svelte over React and `idb` over Dexie (README, "Why this stack"), a higher limit for motion (#36) and for the routine flow (#42).

2. **Do it at once and give a way back, instead of asking first.** Ask first only when there is no way back.
   - Gives up: a checkpoint before each change, so a wrong one can be live for a while.
   - Behind it: an agent's routine change is saved with no approval step (#34), and every merge goes live by itself (#39).

3. **What the person logged is theirs: nothing automatic rewrites it.** Agents and other machines may read past workouts and work on what comes next.
   - Gives up: automatic clean-up and corrections of history.
   - Behind it: agents have no tool that writes a workout (#34). One decision only.

4. **The next thing to do is the biggest thing on the screen, and a task with a beginning and an end gets the screen to itself.**
   - Gives up: a compact screen, and moving freely between tabs in the middle of a task.
   - Behind it: making a routine hides the main bar until it is saved or discarded (#42), and Workout leads with the next routine and two big buttons (#43).

5. **Get it into real use early, then improve it.** Prefer the step that lets people try it on their own phones this week, and automate what will be repeated.
   - Gives up: finishing everything before the first real use.
   - Behind it: every merge goes live by itself, set up in the first days (#39). One decision only, so this is the weakest.

## How well they predict

2026-12-29: 4 of 5 set-aside decisions (#16, #33, #40 and #42's half-made routine right; #17 missed). It wasn't a blind test: the tester's context had project notes and commit titles that gave away #33 and touched #17, #40 and #42. Only #16 was clean.

- **The miss is an exception, not a principle:** the owner chose to start the new look from zero instead of improving the screens there were. #17 is its first step, but doesn't record that choice. One case is too few for a rule, so ask before a redesign.
- A small sample. Always ask about money, sign-in, migrations and deleting data.
