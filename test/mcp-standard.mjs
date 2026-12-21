// Checks one /mcp against the MCP standard for our servers (zyx1121/backlog#120):
// both protocol eras, no echoed version, strict tools with a title and both hints,
// an unknown tool as a JSON-RPC error, and a 401 challenge when a token is required.
import assert from "node:assert/strict"

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "0" },
  "io.modelcontextprotocol/clientCapabilities": {},
}

/**
 * @param {object} o
 * @param {string} o.url the /mcp URL
 * @param {string} [o.token] the bearer token; none for a server without one
 * @param {string} [o.realm] the realm the 401 challenge names
 * @param {string} o.version the SemVer serverInfo.version
 * @param {string} o.readOnly a read-only tool that takes no arguments
 */
export async function checkMcpStandard({ url, token, realm, version, readOnly }) {
  const rpc = async (method, params, headers = {}, bearer = token) => {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(bearer && { authorization: `Bearer ${bearer}` }),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
    return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }
  }
  const modern = (method, params = {}) =>
    rpc(method, { ...params, _meta: META }, {
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": method,
      ...(params.name && { "mcp-name": params.name }),
    })
  const legacy = { "mcp-protocol-version": "2025-11-25" }
  const init = (v) => rpc("initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "test", version: "0" } })

  const first = await init("2025-11-25")
  assert.equal(first.body.result.protocolVersion, "2025-11-25")
  assert.equal(first.body.result.serverInfo.version, version)
  assert.equal((await init("1999-01-01")).body.result.protocolVersion, "2025-11-25", "an unknown version is not echoed")
  assert.equal((await rpc("tools/list", {}, { "mcp-protocol-version": "1999-01-01" })).status, 400)

  assert.deepEqual((await modern("server/discover")).body.result.supportedVersions, ["2026-07-28"])
  const { tools } = (await modern("tools/list")).body.result
  assert.ok(tools.length > 0)
  for (const t of tools) {
    assert.ok(t.title, `${t.name} has a title`)
    assert.equal(typeof t.annotations?.readOnlyHint, "boolean", `${t.name} readOnlyHint`)
    assert.equal(typeof t.annotations?.destructiveHint, "boolean", `${t.name} destructiveHint`)
    assert.equal(t.inputSchema.additionalProperties, false, `${t.name} refuses extra arguments`)
  }
  assert.notEqual((await modern("tools/call", { name: readOnly, arguments: {} })).body.result.isError, true)

  const unknown = await rpc("tools/call", { name: "no_such_tool", arguments: {} }, legacy)
  assert.equal(unknown.body.error.code, -32602, "an unknown tool is a JSON-RPC error")
  const extra = await rpc("tools/call", { name: readOnly, arguments: { bogus: 1 } }, legacy)
  assert.equal(extra.body.result.isError, true, "an extra argument is refused")

  if (token) {
    const none = await rpc("tools/list", {}, {}, "")
    assert.equal(none.status, 401)
    assert.equal(none.headers.get("www-authenticate"), `Bearer realm="${realm}"`)
    const bad = await rpc("tools/list", {}, {}, "wrong")
    assert.equal(bad.status, 401)
    assert.match(bad.headers.get("www-authenticate"), /error="invalid_token"/)
  }
  return tools
}
