# AGENTS.md

Rules for changing this repository.

## Layout

- `app.mjs`: reads the environment and starts the service on 127.0.0.1.
- `lib/server.mjs`: HTTP: `/healthz`, and `/mcp` behind `BOOKING_TOKEN`.
- `lib/mcp.mjs`: the MCP tools and the instructions an agent reads. Every tool has a title, `readOnlyHint` and `destructiveHint`, and a strict input that refuses extra arguments.
- `lib/mcp-http.mjs`: one stateless `/mcp` for MCP 2026-07-28 (`server/discover`) and the 2025 `initialize` era.
- `lib/booking.mjs`: what the tools do: search, property, preview, bookings and status.
- `lib/parse.mjs`: the parsers for each page, and the check for a challenge or a block.
- `lib/pace.mjs`: one read at a time, the per-kind limits and the hour's pause after a block.
- `lib/browser.mjs`: the real Chrome on kilo, through CDP: one tab per read, closed after.
- `kilo/`: the user unit and the script that starts the shared Chrome.
- `scripts/install.sh`: installs or updates the service on kilo.

## Rules

1. Never sign in, book, pay, cancel or change a booking. Never click, type or submit in the browser: a read loads one URL and closes its tab. `preview` reads the property page and returns a link; it never opens the booking form.
2. Every read goes through `Pace`. Do not raise its limits or shorten its gaps, and keep the pause after a block on disk. A block lands on kilo's address and the person's account.
3. A page that is not the one asked for is a block, never an empty answer: each parser returns null for any other page.
4. Do not add a way around a challenge: no other address, no proxy, no stealth plugin, no solver. Stop and tell the person.
5. Read only when a tool is called. Nothing here runs on a timer or watches a page.
6. Pages behind the person's sign-in (the trips page) are never cached, logged or returned as HTML. Their tests use made-up fixtures, never a saved real page. Log lines carry error messages only.
7. Tests fake the browser and satchel. No test sends a request off the machine.
8. A new tool gets a test, a row in the README Tools table and a line in the MCP instructions.
9. Do not publish this to npm or an MCP registry: it automates a site whose terms forbid it, for one person.

## Deploy

The service runs on kilo as the user unit `booking.service`, from a clean checkout of `main`:

```sh
bash scripts/install.sh
```

It clones or updates `~/.local/opt/booking`, writes `~/.config/booking/env` (mode 600) with a token the first time, restarts the unit and adds the MCP server `booking` at user scope. The pause lives in `~/.local/share/booking/pause.json`.
