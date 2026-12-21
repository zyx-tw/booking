// Every page is a fixture, the browser and satchel are fakes, and time is a counter:
// no test sends a request off the machine.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { Booking, propertyRef, searchUrl, stay } from "../lib/booking.mjs"
import { makeServer } from "../lib/mcp.mjs"
import { Pace } from "../lib/pace.mjs"
import { createServer } from "../lib/server.mjs"
import { checkMcpStandard } from "./mcp-standard.mjs"
import { looksBlocked, parseProperty, parseSearch, parseTrips } from "../lib/parse.mjs"

const fixture = (f) => fs.readFileSync(new URL(`fixtures/${f}`, import.meta.url), "utf8")
const NOW = Date.parse("2026-12-12T08:00:00Z")

function clock() {
  let t = NOW
  return { now: () => t, sleep: async (ms) => void (t += ms), add: (ms) => void (t += ms) }
}

function fakeBrowser(pages) {
  const calls = []
  return {
    calls,
    async load(url) {
      calls.push(url)
      const p = pages(url)
      return { status: 200, final_url: url, title: "Booking.com", ...p }
    },
  }
}

function setup(pages, o = {}) {
  const c = clock()
  const pace = new Pace({ now: c.now, sleep: c.sleep, file: o.file })
  const browser = fakeBrowser(pages)
  const booking = new Booking({ browser, pace, now: c.now, satchel: o.satchel ?? (async () => "[]") })
  return { c, pace, browser, booking }
}

const site = (url) => {
  if (url.includes("/searchresults.")) return { html: fixture("search.html") }
  if (url.includes("/hotel/")) return { html: fixture("property.html") }
  return { html: "<html></html>" }
}

test("parseSearch reads the results, filters and sorts from the page's store", () => {
  const r = parseSearch(fixture("search.html"))
  assert.equal(r.destination, "花蓮市")
  assert.equal(r.total, 367)
  assert.equal(r.results.length, 3)
  const first = r.results[0]
  assert.equal(first.id, "tw/le-tao-tao-wen-lu-letaotao-inn")
  assert.equal(first.score, 9.7)
  assert.equal(first.reviews, 190)
  assert.equal(Math.round(first.price), 1700)
  assert.equal(first.currency, "TWD")
  assert.equal(first.free_cancellation_until, "2027-01-05T16:00:00Z")
  assert.ok(r.filters.some((f) => f.id === "fc=2" && f.label === "免費取消"))
  assert.ok(r.sorts.some((s) => s.id === "price"))
})

test("parseProperty reads rooms, rates and their terms", () => {
  const p = parseProperty(fixture("property.html"))
  assert.equal(p.hotel_id, "15767445")
  assert.equal(p.score, 9.7)
  assert.equal(p.rooms.length, 4)
  const rate = p.rooms[0].rates[0]
  assert.equal(rate.block_id, "1576744501_444456901_2_0_0")
  assert.equal(rate.price, 1700)
  assert.equal(rate.left, 2)
  assert.match(rate.cancellation, /免費取消/)
  assert.match(rate.prepayment, /入住前付款/)
  assert.equal(p.checkin_time, "下午3:00 至 下午11:00")
  assert.ok(p.subscores.length >= 5)
  assert.ok(p.review_quotes.length >= 1)
})

test("a page that is not the one asked for parses to null", () => {
  assert.equal(parseSearch("<html><title>Sign in</title></html>"), null)
  assert.equal(parseProperty(fixture("search.html")), null)
  assert.equal(parseSearch(fixture("property.html")), null)
  assert.match(looksBlocked({ status: 403, title: "", html: "" }), /403/)
  assert.match(looksBlocked({ status: 200, title: "Human verification captcha" }), /challenge/)
  assert.equal(looksBlocked({ status: 200, title: "Booking.com" }), "")
})

test("stay fills defaults and refuses bad dates", () => {
  const s = stay({}, NOW)
  assert.equal(s.checkin, "2026-12-13")
  assert.equal(s.checkout, "2026-12-14")
  assert.equal(s.nights, 1)
  assert.throws(() => stay({ checkin: "2026-12-01" }, NOW), /past/)
  assert.throws(() => stay({ checkin: "2027-01-02", checkout: "2027-01-01" }, NOW), /1 to 30 nights/)
})

test("searchUrl carries the stay, filters and sort", () => {
  const s = stay({ checkin: "2027-01-09", checkout: "2027-01-11", children: [5] }, NOW)
  const u = new URL(searchUrl({ destination: "花蓮", free_cancellation: true, min_score: 8, stars: [4], filters: ["ht_id=204"], sort: "price" }, s))
  assert.equal(u.searchParams.get("ss"), "花蓮")
  assert.equal(u.searchParams.get("checkout"), "2027-01-11")
  assert.equal(u.searchParams.get("group_children"), "1")
  assert.equal(u.searchParams.get("age"), "5")
  assert.equal(u.searchParams.get("nflt"), "ht_id=204;fc=2;review_score=80;class=4")
  assert.equal(u.searchParams.get("order"), "price")
})

test("propertyRef takes an id or a URL", () => {
  assert.equal(propertyRef("tw/le-tao-tao-wen-lu-letaotao-inn"), "tw/le-tao-tao-wen-lu-letaotao-inn")
  assert.equal(propertyRef("https://www.booking.com/hotel/tw/le-tao-tao-wen-lu-letaotao-inn.zh-tw.html?checkin=2027-01-09"), "tw/le-tao-tao-wen-lu-letaotao-inn")
  assert.throws(() => propertyRef("nope"), /not a property/)
})

test("search returns results with links that carry the stay, and caches the page", async () => {
  const { booking, browser } = setup(site)
  const a = { destination: "花蓮", checkin: "2027-01-09", checkout: "2027-01-10" }
  const r = await booking.search(a)
  assert.equal(r.results[0].price, 1700)
  assert.match(r.results[0].url, /checkin=2027-01-09/)
  await booking.search(a)
  assert.equal(browser.calls.length, 1)
})

test("preview sums up one rate and books nothing", async () => {
  const { booking } = setup(site)
  const p = await booking.preview({ property: "tw/le-tao-tao-wen-lu-letaotao-inn", rate: "1576744501_444456901_2_0_0", checkin: "2027-01-09", checkout: "2027-01-10" })
  assert.equal(p.booked, false)
  assert.equal(p.room, "雙人房－附陽台")
  assert.equal(p.total, 1700)
  assert.match(p.cancellation, /免費取消/)
  assert.match(p.link, /^https:\/\/www\.booking\.com\/hotel\/tw\/le-tao-tao-wen-lu-letaotao-inn\.zh-tw\.html\?checkin=2027-01-09/)
  await assert.rejects(booking.preview({ property: "tw/le-tao-tao-wen-lu-letaotao-inn", rate: "999", checkin: "2027-01-09" }), /No rate 999/)
  await assert.rejects(booking.preview({ property: "tw/le-tao-tao-wen-lu-letaotao-inn", rate: "1576744501_444456901_2_0_0", count: 3, checkin: "2027-01-09" }), /Only 2/)
})

test("at most 3 property pages in 10 minutes, one at a time and spaced", async () => {
  const { booking, browser, c } = setup(site)
  const start = c.now()
  for (const d of ["2027-01-09", "2027-01-10", "2027-01-11"]) await booking.property({ property: "tw/a", checkin: d })
  await assert.rejects(booking.property({ property: "tw/a", checkin: "2027-01-12" }), /3 property pages/)
  assert.equal(browser.calls.length, 3)
  assert.ok(c.now() - start >= 2 * 6000)
  c.add(10 * 60_000)
  await booking.property({ property: "tw/a", checkin: "2027-01-12" })
  assert.equal(browser.calls.length, 4)
})

test("a block pauses every read for an hour, and the pause survives a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booking-"))
  const file = path.join(dir, "pause.json")
  const blocked = () => ({ status: 202, title: "Booking.com", html: "<html>challenge</html>" })
  const { booking, c } = setup(blocked, { file })
  await assert.rejects(booking.search({ destination: "花蓮" }), /paused for an hour/)
  await assert.rejects(booking.property({ property: "tw/a" }), /paused until/)
  const again = new Pace({ file, now: c.now })
  assert.match(again.paused(), /paused until/)
  c.add(61 * 60_000)
  assert.equal(again.paused(), "")
  fs.rmSync(dir, { recursive: true })
})

test("bookings reads mail first and says when the browser is not signed in", async () => {
  const mail = JSON.stringify([{ id: "x", date: "2026-11-02T01:00:00Z", from_addr: "noreply@booking.com", from_name: "Booking.com", subject: "Confirmed: Test Inn" }])
  let { booking, browser } = setup(site, { satchel: async () => mail })
  let r = await booking.bookings()
  assert.equal(r.mail.count, 1)
  assert.equal(r.site, null)
  assert.equal(browser.calls.length, 0)
  ;({ booking } = setup((u) => ({ html: "<html>sign in</html>", final_url: "https://account.booking.com/sign-in?op=x" })))
  r = await booking.bookings()
  assert.equal(r.mail.count, 0)
  assert.equal(r.site.signed_in, false)
})

test("the MCP server lists the 5 tools, none of which writes", async () => {
  const { booking } = setup(site)
  const server = makeServer(booking)
  const tools = Object.keys(server._registeredTools)
  assert.deepEqual(tools.sort(), ["bookings", "preview", "property", "search", "status"])
  for (const t of Object.values(server._registeredTools)) assert.equal(t.annotations.readOnlyHint, true)
})

test("MCP standard: both eras, no echoed version, strict tools, a 401 challenge", async () => {
  const { booking } = setup(site)
  const server = createServer({ booking, token: "t0k", version: "1.2.3" })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`
    const tools = await checkMcpStandard({ url, token: "t0k", realm: "booking", version: "1.2.3", readOnly: "status" })
    for (const t of tools) assert.equal(t.annotations.readOnlyHint, true)
  } finally {
    server.close()
  }
})

test("a sign-in page with a captcha widget is signed out, not a block", async () => {
  const { booking, pace } = setup(() => ({ html: '<div id="captcha-container"></div>', final_url: "https://account.booking.com/sign-in", title: "Sign in" }))
  const r = await booking.bookings({ source: "site" })
  assert.equal(r.site.signed_in, false)
  assert.equal(pace.paused(), "")
})

test("parseTrips sorts trips into upcoming, past and canceled, with clean links", () => {
  const r = parseTrips(fixture("trips.html"))
  assert.equal(r.upcoming.length, 1)
  assert.deepEqual(r.upcoming[0], { status: "upcoming", destination: "京都", dates: "3月4日 - 3月7日", bookings: 2, link: "https://secure.booking.com/mytrips.zh-tw.html?tid=111aaa&tab=upcoming" })
  assert.equal(r.past.length, 1)
  assert.equal(r.past[0].destination, "台北")
  assert.equal(r.canceled.length, 0)
  assert.equal(parseTrips(fixture("search.html")), null)
})

test("bookings reads the trips page when signed in", async () => {
  const { booking } = setup(() => ({ html: fixture("trips.html"), final_url: "https://secure.booking.com/mytrips.zh-tw.html", title: "您的旅程" }))
  const r = await booking.bookings({ source: "site" })
  assert.equal(r.site.signed_in, true)
  assert.equal(r.site.upcoming[0].bookings, 2)
})

test("a sign-in code mail is not a booking, so auto still reads the trips page", async () => {
  const mail = JSON.stringify([{ id: "c", date: "2026-12-12T09:16:00Z", from_addr: "noreply@booking.com", subject: "Booking.com－您的驗證碼是 ABC123" }])
  const { booking, browser } = setup(() => ({ html: fixture("trips.html"), final_url: "https://secure.booking.com/mytrips.zh-tw.html" }), { satchel: async () => mail })
  const r = await booking.bookings()
  assert.equal(r.mail.count, 0)
  assert.equal(browser.calls.length, 1)
  assert.equal(r.site.signed_in, true)
})
