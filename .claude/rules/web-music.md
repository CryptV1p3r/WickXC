---
paths:
  - "apps/web/src/music/**"
  - "apps/web/music/**"
  - "apps/web/scripts/music-check.ts"
  - "apps/web/e2e/music.spec.ts"
---

# Music player of the top bar

Paths that start with `src/`, `music/` or `e2e/` are in `apps/web`.

* It controls what already plays on the computer and plays nothing itself. Every player, browsers with YouTube Music included, reports to
  the system for the media keys, so one way serves all of them without an account. Spotify's Web API would need a Premium account, an app
  registered by each user and at most five listeners per app (rules of February 2026); YouTube Music has no API.
* The page listens to `/music/events` (server-sent events) of the app's own server and posts to `/music/command`. `fromOwnPage` in
  `music/server.ts` turns away other sites, other origins on localhost, other computers and names that only point here: what
  somebody listens to is private. A 404 or no server (desktop app, macOS) hides the player.
* A page that is not on screen closes its connection: a browser opens only six to one server over HTTP/1.1, and a seventh tab would hang.
  The source stops 20 s after the last page left.
* Windows and WSL: `music/windows.ps1` runs in Windows PowerShell 5.1 (PowerShell 7 has no WinRT) for as long as a page listens. It
  travels as one argument, so it holds no double quotes and only ASCII. It needs `-InputFormat None`, or PowerShell itself reads the
  commands meant for the script. PowerShell's variables ignore case: `$Manager` and `$manager` are one.
* A cover comes after its title: Spotify first reports the new song with the old cover, so the script looks again for five seconds.
* Linux: MPRIS over `busctl`. Its `monitor` only says that something changed; the players are then read anew.
* Tests: `music.spec.ts` stands in for the server. `scripts/music-check.ts` runs the real one against a Chrome that plays, on Linux in
  `verify.sh` and on Windows in the CI job `music`. After a change to `windows.ps1` only that job tells whether it still works.
