// One stateless /mcp for both protocol eras.
// 2026-07-28 requests (a per-request _meta envelope, server/discover) go to the SDK's
// createMcpHandler. 2025-era requests (initialize, no envelope) get a fresh server and a
// stateless transport with plain JSON bodies, as before. Unknown versions are never echoed:
// initialize answers the newest 2025 version, and a bad MCP-Protocol-Version header is a 400.
import { createMcpHandler, isLegacyRequest, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server"
import { toNodeHandler } from "@modelcontextprotocol/node"

/**
 * @param {() => import("@modelcontextprotocol/server").McpServer} factory a new server per request
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, body?: unknown) => Promise<void>}
 */
export function mcpHandler(factory) {
  const modern = createMcpHandler(factory, { legacy: "reject" })
  return toNodeHandler({
    async fetch(request, options) {
      const body = options?.parsedBody ?? (await request.clone().json().catch(() => undefined))
      if (!(await isLegacyRequest(request.clone(), body))) return modern.fetch(request, options)
      const server = factory()
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      await server.connect(transport)
      const response = await transport.handleRequest(request, { parsedBody: body })
      server.close().catch(() => {})
      return response
    },
  })
}
