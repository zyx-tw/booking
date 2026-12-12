// The pace of every Booking.com read, for all sessions at once (one process serves them all):
// - one page at a time, at least gapMs apart;
// - at most `limits[kind]` pages of a kind in a rolling window (3 property pages in 10 minutes);
// - after a block (403, 429, a challenge, a page that is not the one asked for) nothing is read
//   for an hour. The pause is written to disk, so a restart does not end it.
import fs from "node:fs"
import path from "node:path"

export const PAUSE_MS = 60 * 60_000

export class PaceError extends Error {}

export class Pace {
  /**
   * @param {object} o
   * @param {string} [o.file] where the pause is kept; none in tests
   * @param {() => number} [o.now]
   * @param {(ms: number) => Promise<void>} [o.sleep]
   * @param {number} [o.gapMs]
   * @param {number} [o.windowMs]
   * @param {Record<string, number>} [o.limits]
   */
  constructor(o = {}) {
    this.file = o.file ?? ""
    this.now = o.now ?? Date.now
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.gapMs = o.gapMs ?? 6000
    this.windowMs = o.windowMs ?? 10 * 60_000
    this.limits = { search: 4, property: 3, account: 2, ...o.limits }
    this.reads = [] // { kind, at }
    this.last = 0
    this.tail = Promise.resolve()
    this.pause = { until: 0, reason: "" }
    if (this.file) {
      try {
        const saved = JSON.parse(fs.readFileSync(this.file, "utf8"))
        if (Number.isFinite(saved.until)) this.pause = { until: saved.until, reason: String(saved.reason ?? "") }
      } catch {}
    }
  }

  /** Why nothing may be read now, or "". */
  paused() {
    if (this.now() >= this.pause.until) return ""
    const left = Math.ceil((this.pause.until - this.now()) / 60_000)
    return `Booking.com reads are paused until ${new Date(this.pause.until).toISOString()} (${left} min left) after ${this.pause.reason}. Do not retry before then.`
  }

  /** Pages of a kind read in the window, and how many are left. */
  budget(kind) {
    this.reads = this.reads.filter((r) => this.now() - r.at < this.windowMs)
    const used = this.reads.filter((r) => r.kind === kind).length
    return { used, left: Math.max(0, (this.limits[kind] ?? 1) - used) }
  }

  /** Stop all reads for an hour and keep the reason on disk. */
  block(reason) {
    this.pause = { until: this.now() + PAUSE_MS, reason }
    if (this.file) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
      fs.writeFileSync(this.file, JSON.stringify(this.pause), { mode: 0o600 })
    }
    return new PaceError(`Booking.com blocked the read: ${reason}. Reads are paused for an hour. Tell the person; do not retry.`)
  }

  /**
   * Run one read of a kind after the one before it.
   * @template T
   * @param {string} kind search | property | account
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  run(kind, fn) {
    const go = async () => {
      const why = this.paused()
      if (why) throw new PaceError(why)
      const { left } = this.budget(kind)
      if (left === 0) {
        const oldest = this.reads.find((r) => r.kind === kind)
        const wait = Math.ceil((oldest.at + this.windowMs - this.now()) / 60_000)
        throw new PaceError(
          `${this.limits[kind]} ${kind} pages were read in the last ${this.windowMs / 60_000} minutes, the most allowed. Try again in ${wait} min, or answer from what was read.`,
        )
      }
      const wait = this.last + this.gapMs - this.now()
      if (wait > 0) await this.sleep(wait)
      this.reads.push({ kind, at: this.now() })
      try {
        return await fn()
      } finally {
        this.last = this.now()
      }
    }
    const run = this.tail.then(go, go)
    this.tail = run.catch(() => {})
    return run
  }
}
