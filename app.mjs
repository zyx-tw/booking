// The service: reads its settings from the environment and listens on 127.0.0.1.
import fs from "node:fs"
import path from "node:path"
import { Booking } from "./lib/booking.mjs"
import { Chrome } from "./lib/browser.mjs"
import { Pace } from "./lib/pace.mjs"
import { createServer } from "./lib/server.mjs"

const env = process.env
const data = env.BOOKING_DATA || path.join(env.HOME ?? ".", ".local/share/booking")
const pace = new Pace({ file: path.join(data, "pause.json") })
const browser = new Chrome({ cdp: env.BOOKING_CDP, start: env.BOOKING_BROWSER_START, playwright: env.BOOKING_PLAYWRIGHT })
const booking = new Booking({ browser, pace })
// The MCP server reports the package version (SemVer); BOOKING_VERSION is the commit.
const { version } = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"))
const build = env.BOOKING_VERSION || "dev"
const port = Number(env.BOOKING_PORT || 3290)
const token = env.BOOKING_TOKEN || ""

createServer({ booking, token, version, build }).listen(port, "127.0.0.1", () => {
  console.log(`booking ${version} (${build}) listens on 127.0.0.1:${port}, MCP ${token ? "on" : "off"}${pace.paused() ? ", reads paused" : ""}`)
})
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0))
