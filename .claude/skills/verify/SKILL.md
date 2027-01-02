---

name: verify
description: How to launch gymdrn with made-up data, prove a change in the running app, and clean up after. Read it before you say a feature or fix works, and for the read-only check of the live app after a release.
---

# Verify gymdrn in the running app

Windows PowerShell 5.1, from the root of the checkout that has the change. Never sign in to the live app, write to it, or use real workouts here.

## 1. Launch

This makes a new folder in `%TEMP%` for the server's database, logs and captures, and uses two free ports. A new port also means an empty phone database, and no service worker left from another checkout. Don't use 4173: `bun run perf` needs it.

```powershell
function Get-FreePort { $l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 0; $l.Start(); $p = $l.LocalEndpoint.Port; $l.Stop(); $p }
$run = Join-Path $env:TEMP ('gymdrn-verify-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory $run | Out-Null
"run folder: $run"
bun install --frozen-lockfile
bun run build
if ($LASTEXITCODE -ne 0) { throw 'The build failed' }
$port = Get-FreePort
$inspector = Get-FreePort
$env:CI = '1'
node node_modules/wrangler/bin/wrangler.js d1 migrations apply gymdrn --local --persist-to "$run\state" > "$run\migrations.log"
if ($LASTEXITCODE -ne 0) { throw 'The migrations failed' }
$server = Start-Process node -PassThru -WindowStyle Hidden -RedirectStandardOutput "$run\out.log" -RedirectStandardError "$run\err.log" -ArgumentList "node_modules/wrangler/bin/wrangler.js dev --port $port --inspector-port $inspector --persist-to `"$run\state`""
@{ port = $port; id = $server.Id; started = $server.StartTime.ToString('o') } | ConvertTo-Json | Set-Content "$run\run.json"
$ready = $false
foreach ($i in 1..30) { try { if ((Invoke-RestMethod "http://127.0.0.1:$port/api/health" -TimeoutSec 5).ok) { $ready = $true; break } } catch { Start-Sleep 1 } }
if (-not $ready) { Get-Content "$run\err.log" -Tail 20; throw 'The server is not ready' }
"address: http://127.0.0.1:$port"
```

Ready means the address was printed. Keep it and the run folder, printed first: variables don't survive to the next command. If it stops before the address, still do part 5, only with the folder this run printed. Never pick one by date: it can be another run's. Use `127.0.0.1`, not `localhost`: Windows tries IPv6 first there, and each check would time out.

## 2. Check first: right app, right build

```powershell
$run = '<run folder>'
$port = (Get-Content "$run\run.json" -Raw | ConvertFrom-Json).port
$local = (Get-Content build\_app\version.json -Raw | ConvertFrom-Json).version
$served = (Invoke-RestMethod "http://127.0.0.1:$port/_app/version.json").version
"local $local, served $served, same: $($local -eq $served)"
```

`same` must be `True`. `/api/health` alone doesn't prove it: every checkout answers the same.

Then open the address with `preview_open` (`reuseExistingTab: false`, `profileId: "incognito"`, so nothing stays behind), resize it to `pixel-7`, and set the language with `preview_evaluate`, because it follows the computer's:

```js
localStorage.setItem('language', 'en');
location.reload();
```

The page title and the heading say "Today", or "Workout" when a workout is under way. With no data it shows "Make your first routine". Workout is at `/workout`.

## 3. Drive

Use role and accessible name in `preview_act`, and never coordinates: `role=button[name="Start workout"]`, or nested, `role=region[name="Barbell Squat"] >> role=group[name="Set 1"] >> role=textbox[name="Reps"]`. An item of an exercise list: `role=main >> role=listitem >> text="Barbell Squat"`. Wait with `preview_wait_for`. Use `preview_snapshot` when a name isn't found: it is long, and its console warnings about preloads are harmless.

### Log a workout

1. Tab "Workout": button "Start workout" ("Start empty workout" once there are routines).
2. Link "Add exercise". Type `Barbell Squat` in the searchbox "Search exercises", then press the item with exactly that name.
3. In the region "Barbell Squat", group "Set 1": fill "Weight (kg)" with 60 and "Reps" with 5, then press "Done".
4. **Works when** "Done" is pressed, the rest timer runs in the bar at the bottom, and both are still there after a reload.
5. "Finish", then "Finish workout" in the dialog: "Workout saved." shows.

- **Traps:** a weight is saved when the field is left, once the set is done. Finishing removes the sets that aren't done. During a workout the tabs are behind "Go to another screen".

### Make a routine and start it

1. Tab "Workout": link "New routine". Fill "Name", then "Continue".
2. Link "Add exercise", search, pick one. It goes back to the routine.
3. "Save routine": "Routine saved." shows, and the routine's card has "Start <name>".
4. **Works when** "Start <name>" opens a workout with that exercise.

- **Traps:** no main bar until Save or Discard. Leaving halfway keeps a draft, offered as "Continue making <name>".

### Find an exercise

1. Workout: link "Exercises" (at the top right), searchbox "Search exercises", type `bench`.
2. **Works when** the list changes with each letter, and an exercise opens with its instructions.

- **Traps:** only the rows near the screen are in the page, so an exercise that isn't in the snapshot may still be in the list.

### Correct a past workout

1. Workout: link "History" (the clock at the top right), open the workout, press "Edit set 1: ...", change the number, "Save".
2. **Works when** the new number shows there.

### Sign in and back up

1. Make a code for this run's own database. Never run the command that the script prints: it is for the live one.

   ```powershell
   bun run owner-code | Select-String 'Owner code'
   node node_modules/wrangler/bin/wrangler.js d1 execute gymdrn --local --persist-to '<run folder>\state' --file .wrangler/owner-code.sql
   ```
2. Settings (the gear on Today), "Backup and sync": type the code, "Sign in".
3. **Works when** it says "Everything is backed up" and "Last backed up ...".

- **Traps:** with a workout under way it says "Everything else is backed up", because that one goes up when it is finished. During a workout, open `/settings/account` by its address.

For screens that need years of data, use a Playwright test with `seedFiveYears` (`e2e/support/database.ts`).

## 4. Proof

Keep three things: what you did, what the screen showed after it, and what was saved. Read the phone's database with `preview_evaluate`, after a reload:

```js
(async () => {
	const db = await new Promise((ok, no) => {
		const r = indexedDB.open('gymdrn');
		r.onsuccess = () => ok(r.result);
		r.onerror = () => no(r.error);
	});
	const all = (name) =>
		new Promise((ok, no) => {
			const r = db.transaction(name).objectStore(name).getAll();
			r.onsuccess = () => ok(r.result.filter((row) => row.deletedAt === null));
			r.onerror = () => no(r.error);
		});
	const out = {
		workouts: await all('workouts'),
		sets: await all('sets'),
		routines: await all('routines'),
	};
	db.close();
	return out;
})();
```

- A set that is done has a time in `doneAt`. A workout under way has `finishedAt: 0`.
- After signing in, look at the server's copy too: `d1 execute` as above, with `--command "SELECT count(*) FROM records"` in place of `--file`.
- Captures: `preview_snapshot` with `save: true`. Copy the ones you need to the run folder, never into the repo.
- This is Chrome on a computer. Storage, the service worker and the rest timer also need a real iPhone: say so if it wasn't done.

## 5. Clean up

Close the tab you opened with `t3_preview_close`. Then stop only the server this run started, with its child processes:

```powershell
$run = '<run folder>'
if (-not (Test-Path "$run\run.json")) { 'No server was started'; return }
$saved = Get-Content "$run\run.json" -Raw | ConvertFrom-Json
$p = Get-Process -Id $saved.id -ErrorAction SilentlyContinue
if ($p -and $p.StartTime.ToString('o') -eq $saved.started) { taskkill /PID $saved.id /T /F }
Start-Sleep 1
"port free: $(-not (Get-NetTCPConnection -LocalPort $saved.port -State Listen -ErrorAction SilentlyContinue))"
git status --short
```

`port free` must be `True` if a server was started, and git must show only your change. The run folder can stay: it is in `%TEMP%` and has only made-up data.

## The live app, read-only

After a release, and only these two requests. Ask the owner for the address if you don't have it, and never write it in this public repo.

- `<address>/api/health` answers `{"ok":true}`.
- `<address>/_app/version.json` has a different `version` than before the release.
