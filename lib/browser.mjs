// The real Chrome on kilo (kilo-browser, CDP on 127.0.0.1), shared with the zyx web tools and
// the movies agent. A read opens its own tab, waits for the part of the page it needs and
// closes the tab. It never clicks, types or submits anything.
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)

export class Chrome {
  /**
   * @param {object} o
   * @param {string} [o.cdp] e.g. http://127.0.0.1:9377
   * @param {string} [o.start] a script that starts the browser and re-arms its idle stop
   * @param {string} [o.playwright] where playwright-core is
   */
  constructor(o = {}) {
    this.cdp = o.cdp ?? "http://127.0.0.1:9377"
    this.start = o.start ?? ""
    this.playwright = o.playwright ?? "playwright-core"
    this.browser = null
  }

  async context() {
    if (this.start) await run("bash", [this.start], { timeout: 60_000 })
    if (!this.browser || !this.browser.isConnected()) {
      const { chromium } = await import(this.playwright)
      this.browser = await chromium.connectOverCDP(this.cdp)
    }
    return this.browser.contexts()[0]
  }

  /**
   * Load one page and return its HTML once `waitFor` is in it (or after the timeout).
   * @param {string} url
   * @param {{ waitFor?: string, timeoutMs?: number }} [o]
   * @returns {Promise<{ status: number, final_url: string, title: string, html: string }>}
   */
  async load(url, o = {}) {
    const ctx = await this.context()
    const page = await ctx.newPage()
    try {
      const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 })
      // A challenge answers 202 and reloads the page by itself: wait for the content.
      if (o.waitFor) await page.waitForSelector(o.waitFor, { state: "attached", timeout: o.timeoutMs ?? 20_000 }).catch(() => {})
      await page.waitForTimeout(1500)
      const last = await page.evaluate(() => performance.getEntriesByType("navigation")[0]?.responseStatus ?? 0).catch(() => 0)
      return { status: last || res?.status() || 0, final_url: page.url(), title: await page.title(), html: await page.content() }
    } finally {
      await page.close().catch(() => {})
    }
  }

  /** Cookie names for a site: tells whether the person is signed in, without reading values. */
  async cookieNames(url) {
    const ctx = await this.context()
    return (await ctx.cookies(url)).map((c) => c.name)
  }
}
