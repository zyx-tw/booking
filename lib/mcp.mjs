// The MCP tools. Each returns JSON text; a failure returns the cause and the fix as text.
import { McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"

const INSTRUCTIONS = `Booking finds stays on Booking.com and reads one person's own bookings, through the real Chrome on kilo, at a human pace.
- search lists stays for a destination, dates and guests: name, score, the price for the whole stay, free cancellation and the room Booking.com matched. It also returns the filters that destination offers: pass their ids back in filters.
- property reads one stay for the dates: every room and rate with its price, meal, cancellation and payment terms and rooms left, plus review scores and a few short guest quotes.
- preview sums up one rate (a block id from property) for the person to book: room, total, cancellation, payment terms and the link. It books nothing.
- bookings reads the person's own bookings: Booking.com confirmation mail in the synced mailboxes first, then the signed-in trips page: upcoming, past and canceled trips with destination, dates, number of bookings and a link.
- Read only when the person asks. One page at a time: at most 4 searches, 3 property pages and 2 trips pages in 10 minutes. Ask the person to choose before reading more than 3 properties.
- When a read is blocked (403, a challenge) every read pauses for an hour: say so and do not retry. status shows the pause and what is left.
- Booking never signs in, never books, pays, cancels or changes a booking. The person books and pays on Booking.com with the link. If the browser is not signed in, say so; never ask for a password.`

const text = (v) => ({ content: [{ type: "text", text: JSON.stringify(v, null, 2) }] })
const fail = (e) => ({ isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] })
const wrap = (fn) => async (a) => {
  try {
    return text(await fn(a))
  } catch (e) {
    return fail(e)
  }
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const stay = {
  checkin: date.optional().describe("YYYY-MM-DD. Default tomorrow in Taiwan."),
  checkout: date.optional().describe("YYYY-MM-DD. Default the day after checkin."),
  adults: z.number().int().min(1).max(30).optional().describe("Default 2."),
  children: z.array(z.number().int().min(0).max(17)).max(10).optional().describe("Each child's age."),
  rooms: z.number().int().min(1).max(10).optional().describe("Default 1."),
}
const property = z.string().min(3).max(300).describe('The id from search, e.g. "tw/le-tao-tao-wen-lu-letaotao-inn", or a booking.com hotel URL.')

/** @param {import("./booking.mjs").Booking} booking */
export function makeServer(booking, version = "dev") {
  const server = new McpServer({ name: "booking", version }, { instructions: INSTRUCTIONS })
  const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: true }
  // Inputs are strict objects, so a call with an argument the tool does not define is refused.
  const tool = (name, { inputSchema, ...rest }, fn) => server.registerTool(name, { ...rest, inputSchema: z.strictObject(inputSchema) }, fn)

  tool(
    "search",
    {
      title: "Search stays",
      description: "Stays on Booking.com for a destination, dates and guests, with the price for the whole stay, and the filters the destination offers.",
      inputSchema: {
        destination: z.string().min(1).max(100).describe("A city, area or landmark, e.g. '花蓮' or 'Kyoto'."),
        ...stay,
        free_cancellation: z.boolean().optional(),
        breakfast: z.boolean().optional().describe("Breakfast included."),
        min_score: z.union([z.literal(6), z.literal(7), z.literal(8), z.literal(9)]).optional().describe("Guest score at least this."),
        stars: z.array(z.number().int().min(1).max(5)).max(5).optional(),
        filters: z.array(z.string().regex(/^[a-z_]+=[\w.-]+$/i)).max(10).optional().describe("Filter ids from an earlier search, e.g. 'ht_id=204' (hotels) or 'hotelfacility=2' (parking)."),
        sort: z.string().regex(/^[a-z_0-9]+$/).optional().describe("A sort id from an earlier search, e.g. 'price' or 'bayesian_review_score'."),
        limit: z.number().int().min(1).max(20).optional().describe("Default 10."),
      },
      annotations: read,
    },
    wrap((a) => booking.search(a)),
  )
  tool(
    "property",
    {
      title: "Read a stay",
      description: "One stay for the dates: rooms and rates with price, meal, cancellation, payment terms and rooms left; review scores and short guest quotes; check-in times.",
      inputSchema: { property, ...stay },
      annotations: read,
    },
    wrap((a) => booking.property(a)),
  )
  tool(
    "preview",
    {
      title: "Preview a booking",
      description: "A booking preview of one rate for the person to check: room, total, cancellation, payment terms and the link to book it on Booking.com. Books nothing.",
      inputSchema: {
        property,
        rate: z.string().regex(/^[\d_]+$/).describe("A rate's block_id from property."),
        count: z.number().int().min(1).max(10).optional().describe("How many of this room. Default 1."),
        ...stay,
      },
      annotations: read,
    },
    wrap((a) => booking.preview(a)),
  )
  tool(
    "bookings",
    {
      title: "List my bookings",
      description: "The person's own Booking.com bookings: confirmation mail in the synced mailboxes, then the signed-in trips page.",
      inputSchema: { source: z.enum(["auto", "mail", "site"]).optional().describe("auto (default): mail, and the site when no mail is found.") },
      annotations: read,
    },
    wrap((a) => booking.bookings(a)),
  )
  tool(
    "status",
    {
      title: "Read status",
      description: "Whether reads are paused, and how many reads are left in the 10-minute window.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    wrap(() => booking.status()),
  )
  return server
}
