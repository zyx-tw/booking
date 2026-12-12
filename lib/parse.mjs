// Parsers for the Booking.com pages the browser reads. Each returns null when the page is
// not the one we asked for: a caller treats that as a failure (a challenge, a sign-in page),
// never as an empty answer.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

/** HTML to one line of text. */
export function text(html) {
  return String(html ?? "")
    .replace(/<(script|style|svg|noscript)[^>]*>[\s\S]*?<\/\1>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      return ENTITIES[e.toLowerCase()] ?? m
    })
    .replace(/\s+/g, " ")
    .trim()
}

const num = (v) => {
  const n = Number(String(v ?? "").replace(/[^\d.]/g, ""))
  return Number.isFinite(n) && String(v ?? "").match(/\d/) ? n : null
}

/** The text between a label and the next label, inside one block of text. */
function between(s, start, ends) {
  const i = s.indexOf(start)
  if (i < 0) return ""
  let rest = s.slice(i + start.length)
  let cut = rest.length
  for (const e of ends) {
    const j = rest.indexOf(e)
    if (j >= 0 && j < cut) cut = j
  }
  return rest.slice(0, cut).replace(/^[\s•]+|[\s•]+$/g, "").trim()
}

/** The store of a capla page: the Apollo cache the search page renders from. */
function apollo(html) {
  const m = /<script type="application\/json" data-capla-store-data="apollo"[^>]*>([\s\S]*?)<\/script>/.exec(html)
  if (!m) return null
  try {
    return JSON.parse(m[1])
  } catch {
    return null
  }
}

/** "tw/le-tao-tao-inn" from a property's country and page name. */
export const propertyId = (cc, page) => `${String(cc).toLowerCase()}/${page}`

/**
 * The search results page.
 * @returns {null | { destination: string, total: number, results: object[], filters: object[], sorts: object[] }}
 */
export function parseSearch(html) {
  const store = apollo(String(html ?? ""))
  const queries = store?.ROOT_QUERY?.searchQueries
  if (!queries) return null
  const key = Object.keys(queries).find((k) => k.startsWith("search("))
  const r = key && queries[key]
  if (!r || !Array.isArray(r.results)) return null
  const results = r.results
    .filter((p) => p?.__typename === "SearchResultProperty" && p.basicPropertyData)
    .map((p) => {
      const b = p.basicPropertyData
      const block = p.blocks?.[0]
      const price = p.priceDisplayInfoIrene?.displayPrice?.amountPerStay
      const before = p.priceDisplayInfoIrene?.priceBeforeDiscount?.amountPerStay
      const unit = p.matchingUnitConfigurations?.unitConfigurations?.[0]
      const id = propertyId(b.location?.countryCode ?? "", b.pageName)
      return {
        id,
        name: p.displayName?.text ?? "",
        area: p.location?.displayLocation ?? "",
        distance: p.location?.mainDistance ?? "",
        address: [b.location?.address, b.location?.city].filter(Boolean).join(" ").trim(),
        stars: b.starRating?.value ?? null,
        score: b.reviews?.showScore ? b.reviews.totalScore : null,
        score_word: b.reviews?.totalScoreTextTag?.translation ?? "",
        reviews: b.reviews?.reviewsCount ?? 0,
        room: unit?.name ?? "",
        price: num(price?.amountUnformatted) ?? (block ? num(block.finalPrice?.amount) : null),
        price_before_discount: num(before?.amountUnformatted) || null,
        currency: price?.currency || block?.finalPrice?.currency || "",
        price_note: p.priceDisplayInfoIrene?.chargesInfo?.translation ?? "",
        left: block?.onlyXLeftMessage?.translation ?? "",
        free_cancellation_until: block?.freeCancellationUntil ?? null,
        no_prepayment: Boolean(p.policies?.showNoPrepayment),
        meal: p.mealPlanIncluded?.text ?? "",
        sold_out: Boolean(p.soldOutInfo?.isSoldOut),
        url: `https://www.booking.com/hotel/${id}.html`,
      }
    })
  const filters = []
  for (const g of r.filters ?? []) {
    if (!Array.isArray(g.options) || g.field === "popular" || g.field === "popular_sticky") continue
    for (const o of g.options) {
      if (!o?.urlId) continue
      filters.push({ id: o.urlId, group: g.title?.text ?? g.field, label: o.value?.text ?? "", count: o.count ?? null })
    }
  }
  const sorts = (r.sorters ?? []).map((s) => ({ id: s.option?.name, label: String(s.option?.captionTranslationTag?.translation ?? "").trim() })).filter((s) => s.id)
  return {
    destination: r.destinationLocation?.name?.text ?? "",
    total: r.pagination?.nbResultsTotal ?? results.length,
    results,
    filters,
    sorts,
  }
}

/** A JSON value written after `key:` in a page script. */
function scriptValue(html, key) {
  const m = new RegExp(`${key}\\s*:\\s*`).exec(html)
  if (!m) return undefined
  const rest = html.slice(m.index + m[0].length)
  if (rest[0] === "'") return rest.slice(1, rest.indexOf("'", 1))
  // A JSON array or object: find its end by counting brackets outside strings.
  if (rest[0] !== "[" && rest[0] !== "{") return undefined
  let depth = 0
  let str = false
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]
    if (str) {
      if (c === "\\") i++
      else if (c === '"') str = false
    } else if (c === '"') str = true
    else if (c === "[" || c === "{") depth++
    else if (c === "]" || c === "}") {
      depth--
      if (depth === 0) {
        try {
          return JSON.parse(rest.slice(0, i + 1))
        } catch {
          return undefined
        }
      }
    }
  }
  return undefined
}

/** The rows of the room table, by block id: their text. */
function roomRows(html) {
  const rows = new Map()
  const re = /<tr[^>]*data-block-id="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g
  for (let m; (m = re.exec(html)); ) rows.set(m[1], text(m[2]))
  return rows
}

const LABELS = ["餐食", "取消預訂", "預付款項", "選擇", "免費取消期限內"]

/**
 * A property page, read with dates: the property, its rooms and every rate with its price,
 * meal, cancellation and payment terms.
 */
export function parseProperty(html) {
  html = String(html ?? "")
  const rooms = scriptValue(html, "b_rooms_available_and_soldout")
  if (!Array.isArray(rooms)) return null
  let ld = {}
  const m = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(html)
  if (m) {
    try {
      ld = JSON.parse(m[1])
    } catch {}
  }
  const rows = roomRows(html)
  const page = text(html)
  const sub = []
  for (const s of html.matchAll(/data-testid="review-subscore"[^>]*>([\s\S]{0,400}?)<\/div>/g)) {
    const t = text(s[1]).split(",")
    const score = num(t[1])
    if (t[0] && score !== null && !sub.some((x) => x.name === t[0].trim())) sub.push({ name: t[0].trim(), score })
  }
  const quotes = []
  for (const q of html.matchAll(/data-testid="featuredreviewcard-text"[^>]*>([\s\S]{0,1200}?)<\/div>/g)) {
    const t = text(q[1]).replace(/閱讀更多$/, "").replace(/^「\s*|\s*」$/g, "").trim()
    if (t && !quotes.includes(t)) quotes.push(t)
  }
  const description = /data-testid="property-description"[^>]*>([\s\S]*?)<\/p>/.exec(html)
  const checkin = /入住時間\s*(.{0,30}?(?:至|後|前)\s*\S+)/.exec(page)?.[1] ?? ""
  const checkout = /退房時間\s*(.{0,30}?(?:至|後|前)\s*\S+)/.exec(page)?.[1] ?? ""
  return {
    hotel_id: scriptValue(html, "b_hotel_id") ?? "",
    name: ld.name ?? "",
    url: String(ld.url ?? "").replace(/\.[a-z]{2}(-[a-z]{2})?\.html$/, ".html"),
    address: [ld.address?.addressRegion, ld.address?.addressLocality].filter(Boolean).join(" "),
    score: num(ld.aggregateRating?.ratingValue),
    reviews: num(ld.aggregateRating?.reviewCount) ?? 0,
    subscores: sub,
    review_quotes: quotes.slice(0, 6),
    description: description ? text(description[1]).slice(0, 600) : String(ld.description ?? ""),
    checkin_time: checkin,
    checkout_time: checkout,
    currency: scriptValue(html, "b_selected_currency") ?? "",
    rooms: rooms.map((r) => ({
      room_id: String(r.b_id),
      name: r.b_name ?? "",
      rates: (r.b_blocks ?? []).map((b) => {
        const row = rows.get(b.b_block_id) ?? ""
        return {
          block_id: b.b_block_id,
          price: num(b.b_raw_price),
          price_text: b.b_price ?? "",
          max_persons: b.b_max_persons ?? null,
          genius: Boolean(b.b_rate_is_genius),
          cancellation_type: b.b_cancellation_type ?? "",
          meal: b.b_mealplan_included_name || between(row, "餐食", LABELS.filter((l) => l !== "餐食")),
          cancellation: between(row, "取消預訂", ["預付款項", "選擇"]),
          prepayment: between(row, "預付款項", ["選擇"]),
          left: /我們還有\s*(\d+)\s*間/.exec(row)?.[1] ? Number(/我們還有\s*(\d+)\s*間/.exec(row)[1]) : null,
          size: /(\d+(?:\.\d+)?)\s*m²/.exec(row)?.[0] ?? "",
        }
      }),
    })),
  }
}

/**
 * A refusal we can tell from the answer itself: 403, 429 or a challenge title. Anything else that
 * is not the page asked for is caught by its parser returning null. The page body is not
 * searched for captcha words: sign-in pages and normal pages embed such widgets too.
 */
export function looksBlocked({ status, title }) {
  if (status === 403 || status === 429) return `HTTP ${status}`
  const t = String(title ?? "")
  if (/captcha|challenge|verify you are|robot|access denied|驗證/i.test(t)) return `a challenge page ("${t.slice(0, 60)}")`
  return ""
}

/** One trip card: a link to the trip with its city, dates and how many bookings it holds. */
function tripCards(html, status) {
  const out = []
  const re = /<a[^>]*href="(https:\/\/secure\.booking\.com\/mytrips[^"]*)"[^>]*>([\s\S]*?)<\/a>/g
  for (let m; (m = re.exec(html)); ) {
    const url = new URL(m[1].replaceAll("&amp;", "&"))
    const tid = url.searchParams.get("tid")
    if (!tid) continue
    const parts = [...m[2].matchAll(/<(?:div|span)[^>]*>([^<]+)<\/(?:div|span)>/g)].map((x) => text(x[1])).filter(Boolean)
    const count = parts.find((x) => /\d+\s*筆訂單/.test(x))
    const link = new URL("https://secure.booking.com/mytrips.zh-tw.html")
    link.searchParams.set("tid", tid)
    if (url.searchParams.get("tab")) link.searchParams.set("tab", url.searchParams.get("tab"))
    out.push({
      status,
      destination: parts[0] ?? "",
      dates: parts.find((x) => /\d+月\d+日/.test(x)) ?? "",
      bookings: count ? Number(/(\d+)/.exec(count)[1]) : null,
      link: link.toString(),
    })
  }
  return out
}

/** The part of the page inside one tab panel. */
function panel(html, id) {
  const i = html.search(new RegExp(`role="tabpanel"[^>]*id="${id}"`))
  if (i < 0) return ""
  const next = html.slice(i + 10).search(/role="tabpanel"|<footer|id="FooterRegion"/)
  return next < 0 ? html.slice(i) : html.slice(i, i + 10 + next)
}

/**
 * The signed-in trips page: the person's trips, upcoming, past and canceled. A trip lists its
 * destination, dates and number of bookings; its link opens the bookings on Booking.com.
 * Returns null when the page is not the trips page.
 * @returns {null | { upcoming: object[], past: object[], canceled: object[] }}
 */
export function parseTrips(html) {
  html = String(html ?? "")
  if (!/mytrips|訂單和旅程/.test(html) || !/id="past-tab-trigger"|尚未預訂任何旅程/.test(html)) return null
  const past = panel(html, "past")
  const canceled = panel(html, "canceled")
  let rest = html
  for (const p of [past, canceled]) if (p) rest = rest.replace(p, "")
  return {
    upcoming: tripCards(rest, "upcoming"),
    past: tripCards(past, "past"),
    canceled: tripCards(canceled, "canceled"),
  }
}
