# PassDesk

Fest passes and a door check-in desk for a 500-student college fest with four workshops.
Built for the ShipFast 15-hour sprint (ACM Student Chapter, XIM University).

The client's one hard constraint: **a pass must not be used twice, even when the hall Wi-Fi drops for five minutes.**

## What it does

- **Issue a pass** at the desk: student name, roll number, workshop. The server gives back a unique
  code (`PD-XXXXXX`), and one roll number can hold only one pass.
- **Check in at the door** by typing the code. The first check-in is recorded with a time and a gate.
  A second attempt with the same code is refused and shows the original check-in time.
- **Works offline.** If the door tablet has no network, the check-in is written to the device's own
  ledger and queued. The queue posts itself when the connection returns. While offline the device
  still refuses a second use of a code it has already checked in.
- **Ledger** shows every entry with time, pass, gate and sync state (`synced`, `queued`, `conflict`).

## Run it

Requires Node 18 or newer. No dependencies, no build step.

```
node server.js
```

Then open http://localhost:4317 (set `PORT` to change it).

## How it works

- `server.js` is a single Node HTTP server: it serves the static files in this folder and four JSON endpoints
  (`POST /api/passes`, `POST /api/checkins`, `GET /api/state`, `GET /api/health`).
  State is kept in `data/db.json` (created on first write).
- `app.js` is the whole client. It keeps a local copy of passes and check-ins in
  `localStorage`, writes a check-in locally first, then tries the server. Failed posts stay in a
  queue that is flushed every four seconds and on the browser's `online` event.
- Each check-in carries a client-generated `client_checkin_id`. The server treats a repeat of the
  same id as the same check-in (idempotent retry, so a lost response cannot create a duplicate),
  and a different id for an already-used pass as a duplicate that is refused with 409.
- `sw.js` caches the app shell so the page itself loads with no network.

## Edge cases handled

| Case | Handling |
| --- | --- |
| Same pass twice at the door | Local ledger blocks it immediately; the server also refuses with 409 and returns the first check-in |
| Wi-Fi drops at the door | Check-in is saved locally and queued; the UI says so plainly; sync is automatic on reconnect |
| Response lost mid-request (retry) | `client_checkin_id` makes the retry idempotent instead of a second entry |
| Two gates, same pass, both offline | Both accept locally; on sync the server keeps the first arrival and marks the second device's entry `conflict` in its ledger |
| Roll number reused at the desk | Second pass for the same roll number is refused (409) |
| Unknown code at the door | Refused, with a clear message, and offline it says only synced passes can be checked |

## What this is not

- No QR scanning: codes are typed or pasted. A scanner is the obvious v2 input.
- No authentication on the desk or gate: anyone with the URL can issue or check in. Real deployment
  needs staff login.
- Single server, JSON file, no locking: fine for one fest desk, not for many writers at once.

## License

MIT.
