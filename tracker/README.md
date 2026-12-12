# Windows driver tracker

1. Close ETS2 and ATS. On the Tracker tab click Download for Windows, then double-click NorrFoodSetup.exe.
2. Click Create pairing code, then Copy pairing code. Paste it into the installer and click Install. The code is private and includes your dashboard address and key. Setup detects Steam games automatically. If detection fails, choose the game folder containing the bin directory.
3. Start the game normally or through TruckersMP and accept the game's SDK prompt. The watcher starts at sign-in, detects the game automatically and reads revision-12 shared memory. It tracks ETS2 and ATS, including single-player: it does not certify multiplayer presence. Use one game at a time.
4. Finish a freight delivery. Only the simulator's delivery event creates a job; cancelling or simply closing the game doesn't count. The tracker sends driven kilometres rounded to the nearest metre, not route-planner distance. Uploads retry if the server is offline; repeated deliveries in the queue retain their original event ID. The browser does not need to be open. If a tracker was not running for the delivery event, submit it manually for review.

The token is encrypted for your Windows account. State is in `%LOCALAPPDATA%\VTC Dispatch`. Check `plugin-status.txt` after launching the game to confirm the installed plugin reports revision 12. On rejected uploads, inspect `upload-status.txt`. A stale token requires a fresh pairing; to recover pending deliveries, use a replacement token **for the same driver on the same dashboard** and update only the encrypted token in the config (do not reuse a queue for another driver). Driver-owned telemetry is not tamper-proof anti-cheat.

To remove: delete **VTC Dispatch Tracker** from `shell:startup`, sign out and back in, then remove the local state folder after all jobs have uploaded. The shared telemetry plugin may also be used by other applications; do not remove it unless you know it is no longer needed.
