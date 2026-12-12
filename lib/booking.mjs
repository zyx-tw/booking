// What the tools do. Every page comes from the real browser through the pace; public pages are
// kept for 10 minutes so a follow-up question does not read the site again. Pages behind the
// person's sign-in are never kept, logged or returned as HTML.
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { PaceError } from "./pace.mjs"
import { looksBlocked, parseProperty, parseSearch, parseTrips } from "./parse.mjs"

const exec = promisify(execFile)

export const SITE = "https://www.booking.com"
export const TRIPS = "https://secure.booking.com/mytrips.zh-tw.html"
const CACHE_MS = 10 * 60_000
const DATE = /^\d{4}-\d{2}-\d{2}$/

/** Today in Taiwan, YYYY-MM-DD. */
export const today = (now = Date.now()) => new Date(now + 8 * 3_600_000).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const round = (n) => (n === null || n === undefined ? null : Math.round(n * 100) / 100)

/** Check and fill in the stay: dates, nights, adults, children's ages, rooms. */
export function stay(a, now = Date.now()) {
  const checkin = a.checkin ?? addDays(today(now), 1)
  const checkout = a.checkout ?? addDays(checkin, 1)
  if (!DATE.test(checkin) || !DATE.test(checkout)) throw new Error("checkin and checkout are YYYY-MM-DD.")
  const nights = Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86_400_000)
  if (!(nights >= 1 && nights <= 30)) throw new Error("checkout must be 1 to 30 nights after checkin.")
  if (checkin < today(now)) throw new Error(`checkin ${checkin} is in the past.`)
  const adults = a.adults ?? 2
  const children = a.children ?? []
  const rooms = a.rooms ?? 1
  return { checkin, checkout, nights, adults, children, rooms }
}

function stayParams(s) {
  const q = new URLSearchParams({
    checkin: s.checkin,
    checkout: s.checkout,
    group_adults: String(s.adults),
    no_rooms: String(s.rooms),
    group_children: String(s.children.length),
  })
  for (const age of s.children) q.append("age", String(age))
  q.set("selected_currency", "TWD")
  return q
}

/** "tw/some-inn" from an id or any booking.com hotel URL. */
export function propertyRef(v) {
  const s = String(v ?? "").trim()
  const m = /(?:booking\.com\/hotel\/)?([a-z]{2})\/([a-z0-9-]+?)(?:\.[a-z]{2}(?:-[a-z]{2})?)?(?:\.html)?(?:[?#].*)?$/i.exec(s)
  if (!m) throw new Error(`${s} is not a property: pass the id from search, like "tw/le-tao-tao-wen-lu-letaotao-inn", or its booking.com URL.`)
  return `${m[1].toLowerCase()}/${m[2]}`
}

export const searchUrl = (a, s) => {
  const q = new URLSearchParams({ ss: a.destination })
  for (const [k, v] of stayParams(s)) q.append(k, v)
  q.set("lang", "zh-tw")
  const nflt = [...(a.filters ?? [])]
  if (a.free_cancellation) nflt.push("fc=2")
  if (a.breakfast) nflt.push("mealplan=1")
  if (a.min_score) nflt.push(`review_score=${a.min_score * 10}`)
  for (const st of a.stars ?? []) nflt.push(`class=${st}`)
  if (nflt.length) q.set("nflt", [...new Set(nflt)].join(";"))
  if (a.sort) q.set("order", a.sort)
  return `${SITE}/searchresults.zh-tw.html?${q}`
}

export const propertyUrl = (ref, s) => `${SITE}/hotel/${ref}.zh-tw.html?${stayParams(s)}`

export class Booking {
  /**
   * @param {object} o
   * @param {{ load: (url: string, o?: object) => Promise<{status: number, final_url: string, title: string, html: string}> }} o.browser
   * @param {import("./pace.mjs").Pace} o.pace
   * @param {(args: string[]) => Promise<string>} [o.satchel] runs satchel and returns stdout
   * @param {() => number} [o.now]
   */
  constructor(o) {
    this.browser = o.browser
    this.pace = o.pace
    this.now = o.now ?? Date.now
    this.satchel = o.satchel ?? (async (args) => (await exec("satchel", args, { timeout: 60_000, maxBuffer: 16 << 20 })).stdout)
    this.cache = new Map()
  }

  /** Read one public page through the pace, check it is the page asked for, and parse it. */
  async #page(kind, url, waitFor, parse) {
    const hit = this.cache.get(url)
    if (hit && hit.until > this.now()) return hit.value
    const page = await this.pace.run(kind, () => this.browser.load(url, { waitFor }))
    const blocked = looksBlocked(page)
    const value = blocked ? null : parse(page.html)
    const landed = `${page.final_url.split("?")[0]}, "${page.title.slice(0, 80)}", HTTP ${page.status}`
    if (!value) throw this.pace.block(`${blocked || `the ${kind} page was not the one asked for`} (landed on ${landed})`)
    this.cache.set(url, { until: this.now() + CACHE_MS, value })
    return value
  }

  async search(a) {
    const s = stay(a, this.now())
    const limit = a.limit ?? 10
    const r = await this.#page("search", searchUrl(a, s), 'script[data-capla-store-data="apollo"]', parseSearch)
    const want = new Set([...(a.filters ?? [])])
    return {
      destination: r.destination,
      stay: s,
      total: r.total,
      results: r.results.slice(0, limit).map((p) => ({
        ...p,
        price: round(p.price),
        price_before_discount: round(p.price_before_discount),
        url: `${SITE}/hotel/${p.id}.zh-tw.html?${stayParams(s)}`,
      })),
      // The filters this destination offers, to pass back in `filters`.
      filters: r.filters.filter((f) => want.has(f.id) || /^(fc|mealplan|review_score|class|ht_id|hotelfacility|distance|di)=/.test(f.id)).slice(0, 60),
      sorts: r.sorts,
      note: `Prices are for the whole stay (${s.nights} night${s.nights > 1 ? "s" : ""}), in TWD. Check a property with property before quoting a rate.`,
    }
  }

  async property(a) {
    const ref = propertyRef(a.property)
    const s = stay(a, this.now())
    const url = propertyUrl(ref, s)
    const p = await this.#page("property", url, "#hprt-table", parseProperty)
    return {
      id: ref,
      ...p,
      stay: s,
      rooms: p.rooms.map((r) => ({ ...r, rates: r.rates.map((x) => ({ ...x, price: round(x.price) })) })),
      url,
      note: p.rooms.length ? "price is for the whole stay and the rooms asked for, as Booking.com shows it." : "No room is free for these dates.",
    }
  }

  /** A preview of one rate: nothing is booked, held or sent. */
  async preview(a) {
    const p = await this.property(a)
    let room
    let rate
    for (const r of p.rooms) {
      const x = r.rates.find((x) => x.block_id === a.rate)
      if (x) {
        room = r
        rate = x
        break
      }
    }
    if (!rate) {
      const ids = p.rooms.flatMap((r) => r.rates.map((x) => `${x.block_id} (${r.name})`))
      throw new Error(`No rate ${a.rate} for these dates. Rates now: ${ids.join(", ") || "none, the property is full"}.`)
    }
    const count = a.count ?? 1
    if (rate.left !== null && count > rate.left) throw new Error(`Only ${rate.left} of this room is left.`)
    return {
      booked: false,
      property: p.name,
      address: p.address,
      checkin: p.stay.checkin,
      checkout: p.stay.checkout,
      nights: p.stay.nights,
      guests: { adults: p.stay.adults, children: p.stay.children.length },
      room: room.name,
      rate: rate.block_id,
      count,
      total: round(rate.price * count),
      currency: p.currency || "TWD",
      meal: rate.meal,
      cancellation: rate.cancellation || rate.cancellation_type,
      prepayment: rate.prepayment,
      left: rate.left,
      checkin_time: p.checkin_time,
      checkout_time: p.checkout_time,
      link: p.url,
      next: `Nothing was booked. The person opens the link, picks "${room.name}" (${count}), and fills in and pays on Booking.com.`,
    }
  }

  /** The person's own bookings: confirmation mail first (no site read), then the signed-in trips page. */
  async bookings(a = {}) {
    const from = a.source ?? "auto"
    const out = { mail: null, site: null }
    if (from === "auto" || from === "mail") {
      const raw = await this.satchel(["find", "--from", "booking.com", "--json"])
      // Sign-in codes come from the same sender: they are not bookings.
      const msgs = JSON.parse(raw || "[]").filter((m) => !/驗證碼|verification code|sign.?in code|登入/i.test(String(m.subject ?? "")))
      out.mail = {
        count: msgs.length,
        messages: msgs.slice(0, 20).map((m) => ({ date: m.date, subject: m.subject, from: m.from_addr })),
      }
    }
    if (from === "site" || (from === "auto" && !out.mail?.count)) {
      const page = await this.pace.run("account", () => this.browser.load(TRIPS, { waitFor: "body" }))
      const landed = `${page.final_url.split("?")[0]}, "${page.title.slice(0, 80)}"`
      // A signed-out browser is sent to the sign-in page: that is an answer, not a block.
      if (/^https:\/\/account\.booking\.com\//.test(page.final_url) || /sign-in|signin|login/i.test(page.final_url.split("?")[0])) {
        out.site = { signed_in: false, note: "The browser on kilo is not signed in to Booking.com. Ask the person to sign in there; never ask for a password." }
      } else {
        const blocked = looksBlocked(page)
        if (blocked) throw this.pace.block(`${blocked} (landed on ${landed})`)
        const trips = parseTrips(page.html)
        out.site = trips
          ? { signed_in: true, ...trips }
          : { signed_in: true, error: `The trips page loaded (${landed}), but its layout is not one this server can read yet.` }
      }
    }
    return out
  }

  status() {
    const k = ["search", "property", "account"]
    return {
      paused: this.pace.paused() || null,
      read_in_last_10_min: Object.fromEntries(k.map((x) => [x, this.pace.budget(x).used])),
      left_in_window: Object.fromEntries(k.map((x) => [x, this.pace.budget(x).left])),
    }
  }
}

export { PaceError }
