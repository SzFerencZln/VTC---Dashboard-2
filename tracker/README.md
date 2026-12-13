# Windows driver tracker

Before installing, read https://norrfood-express.com/legal#tracker. The optional tracker runs at Windows sign-in. It sends delivery routes, cargo and distances, including free driving and single-player activity, to your paired dashboard. Offline uploads retry automatically. You can use manual job logging instead.

Tracker 9 upgrade: finish your job, wait for uploads, close both games and choose Exit tracker from the tray if available. Run NorrFoodSetup.exe with the pairing field blank on the same Windows account. Accept the tracking notice and click Install. Skip the first installation steps below.

Open NorrFood Express Tracker from Start or the tray. Closing the window hides it. Exit tracker stops tracking. Preferences are stored in desktop.json. Automatic checks at launch and daily downloads can be disabled. The tracker verifies the installer against the SHA-256 checksum from the same HTTPS site and asks before installation.

Discord Rich Presence is off by default. Open Discord desktop, enable activity sharing there and select Show game and driving status in the tracker. Route and cargo require a second checkbox. This includes single-player and works independently of Live Map. No bot or Discord token is needed.

Live Map: enable Settings > Live Map. Pairing resets sharing to off. While driving, the tracker checks for permission and sends game position, direction and job status about every 10 seconds when enabled. Speed and cargo are optional. No position history is queued. Pausing or quitting stops updates and markers expire after 45 seconds. Both single-player and multiplayer are included.

First installation

1. Close ETS2 and ATS. On the Tracker tab click Download for Windows, then double-click NorrFoodSetup.exe.
2. Click Create pairing code, then Copy pairing code. Paste it into the installer and click Install. The code is private and includes your dashboard address and key. Setup detects Steam games automatically. If detection fails, choose the game folder containing the bin directory.
3. Start the game normally or through TruckersMP and accept the game's SDK prompt. The watcher starts at sign-in, detects the game automatically and reads revision-12 shared memory. It tracks ETS2 and ATS, including single-player: it does not certify multiplayer presence. Use one game at a time.
4. Free driving adds odometer distance to points without creating deliveries. Completed jobs use the game delivery distance once. Cancelled jobs credit observed driving only. Free driving uploads after a kilometre or about 15 seconds. Offline uploads retry automatically. Refresh the dashboard to see points.

The token is encrypted for your Windows account. State is in `%LOCALAPPDATA%\VTC Dispatch`. Check `plugin-status.txt` after launching the game to confirm the installed plugin reports revision 12. On rejected uploads, inspect `upload-status.txt`. A stale token requires a fresh pairing; to recover pending deliveries, use a replacement token **for the same driver on the same dashboard** and update only the encrypted token in the config (do not reuse a queue for another driver). Driver-owned telemetry is not tamper-proof anti-cheat.

To remove: choose Exit tracker, remove NorrFood Express Tracker from shell:programs, delete **VTC Dispatch Tracker** from `shell:startup`, sign out and back in, then remove the local state folder after all jobs have uploaded. The shared telemetry plugin may also be used by other applications; do not remove it unless you know it is no longer needed.
