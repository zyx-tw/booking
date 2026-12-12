<div align="center">

<h1>booking</h1>

<p><strong>An MCP server that finds stays on Booking.com, reads rooms and rates, previews a booking and lists your own bookings, through your own browser.</strong></p>

[![CI](https://img.shields.io/github/actions/workflow/status/zyx-tw/booking/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/zyx-tw/booking/actions)
[![MCP](https://img.shields.io/badge/MCP-server-000000?style=flat-square)](https://modelcontextprotocol.io)
[![License](https://img.shields.io/github/license/zyx-tw/booking?style=flat-square)](LICENSE)

</div>

```text
> Somewhere in Hualien for 2 on Jan 9, free cancellation, rated 8 or more
search { "destination": "花蓮", "checkin": "2027-01-09", "free_cancellation": true, "min_score": 8 }
  樂逃逃文旅 Letaotao Inn   9.7 (190)   TWD 1,700   free cancellation until Jan 5
  路境行旅-花蓮文化館        8.2 (2039)  TWD 1,419
property { "property": "tw/le-tao-tao-wen-lu-letaotao-inn", "checkin": "2027-01-09" }
  雙人房－附陽台   TWD 1,700   2 left   free cancellation before Jan 6, pay at the property
preview { "property": "tw/le-tao-tao-wen-lu-letaotao-inn", "rate": "1576744501_444456901_2_0_0", "checkin": "2027-01-09" }
  booked: false, total TWD 1,700, link to book it yourself
```

For one person who lets an agent shortlist a stay. The agent searches, compares rooms and terms, and hands over a preview with a link. The person books and pays on Booking.com.

> [!WARNING]
> Booking.com's terms do not allow automated access. This is a personal tool: it reads only when asked, one page at a time, and stops for an hour when the site says no. It is not published to npm or any MCP registry.

## Features

- **Search**: stays for a destination, dates and guests, with the price for the whole stay, scores, free cancellation and the filters the destination offers.
- **Rooms and rates**: every room and rate with price, meal, cancellation and payment terms, rooms left, review scores and short guest quotes.
- **Booking preview**: one rate summed up with its total and terms, and the link to book it. Nothing is booked or held.
- **Your bookings**: Booking.com confirmation mail from a local mail archive, then the signed-in trips page.
- **A human pace**: one page at a time, at most 3 property pages in 10 minutes, and an hour's pause after a block, kept across restarts.

## Quick start

On a host with Chrome and its DevTools port on 127.0.0.1:9377:

```sh
git clone https://github.com/zyx-tw/booking && cd booking
npm ci --omit=dev
BOOKING_TOKEN=$(openssl rand -hex 32) node app.mjs
```

Add it to Claude Code:

```sh
claude mcp add --scope user --transport http booking http://127.0.0.1:3290/mcp --header "Authorization: Bearer <BOOKING_TOKEN>"
```

On kilo, `bash scripts/install.sh` does all of this as a user unit. See [Deploy](AGENTS.md#deploy).

## Usage

| You ask | It calls |
|---------|----------|
| "Stays in Hualien on Jan 9 for 2, breakfast included" | `search { "destination": "花蓮", "checkin": "2027-01-09", "breakfast": true }` |
| "What rooms does the first one have?" | `property { "property": "tw/le-tao-tao-wen-lu-letaotao-inn", "checkin": "2027-01-09" }` |
| "Get the balcony room ready for me to book" | `preview { "property": "...", "rate": "1576744501_444456901_2_0_0", "checkin": "2027-01-09" }` |
| "What have I booked?" | `bookings {}` |
| "Can you still read Booking?" | `status {}` |

## Tools

| Tool | Does | Writes? |
|------|------|---------|
| `search` | Stays for a destination, dates and guests, with filters and sorts the destination offers | read |
| `property` | One stay for the dates: rooms, rates, terms, rooms left, scores and guest quotes | read |
| `preview` | One rate summed up for the person to book: room, total, terms and the link | read |
| `bookings` | The person's own bookings from confirmation mail, then the signed-in trips page: upcoming, past and canceled trips with dates, count and link | read |
| `status` | Whether reads are paused, and how many are left in the window | read |

## Configuration

| Key | Sets | Default |
|-----|------|---------|
| `BOOKING_TOKEN` | The bearer token for `/mcp` | required |
| `BOOKING_PORT` | The port on 127.0.0.1 | `3290` |
| `BOOKING_CDP` | The Chrome DevTools address | `http://127.0.0.1:9377` |
| `BOOKING_BROWSER_START` | A script that starts Chrome before a read | none |
| `BOOKING_DATA` | Where the pause is kept | `~/.local/share/booking` |
| `BOOKING_VERSION` | The version `/healthz` shows | `dev` |

## How it works

```mermaid
flowchart LR
  A[agent] -- MCP --> B[booking] -- one tab per read --> C[Chrome] --> D[Booking.com]
  B -- satchel find --> E[mail archive]
```

Each read opens one tab, waits for the data the page renders from, and closes the tab. Search results come from the page's own data store, rooms and rates from the property page's room table. A page that is not the one asked for counts as a block.

## For AI agents

Facts for coding agents and LLM tools. The rules for changing the code are in [AGENTS.md](AGENTS.md).

- **Summary**: An MCP server that searches Booking.com, reads rooms and rates, previews a booking and lists the person's bookings, through a real Chrome on the same host.
- **Type**: mcp
- **Interfaces**: MCP `booking` at `/mcp` on 127.0.0.1 (streamable HTTP, bearer token), `/healthz`
- **Install**: `bash scripts/install.sh` on kilo
- **Run**: `BOOKING_TOKEN=dev node app.mjs`
- **Verify**: `curl -s http://127.0.0.1:3290/healthz` prints `"ok":true`
- **Config**: `BOOKING_TOKEN`, `BOOKING_PORT`, `BOOKING_CDP`, `BOOKING_BROWSER_START`, `BOOKING_DATA`
- **Secrets**: `BOOKING_TOKEN`, in `~/.config/booking/env` and the MCP config
- **Limits**: Reads need Chrome on the same host. Never books, pays, cancels or signs in. At most 4 searches, 3 property pages and 2 trips pages in 10 minutes. Reading the trips page needs the browser to be signed in to Booking.com.

## Development

```sh
npm install
npm test
```

CI runs the tests with the browser faked and every page a fixture.

## License

[MIT](LICENSE)
