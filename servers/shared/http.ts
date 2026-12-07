/**
 * Serves an MCP server over streamable HTTP at POST /mcp, the transport
 * Market Canopy connects to. Stateless: every request gets a fresh server, so
 * any number of instances can run behind a load balancer.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const MAX_BODY_BYTES = 1_000_000;

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error('request body too large');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function serveMcp(build: () => McpServer): Server {
  return createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (path === '/health') {
      response.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    if (path !== '/mcp') {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== 'POST') {
      // Stateless servers have no stream to resume and no session to delete.
      response.writeHead(405, { allow: 'POST' }).end();
      return;
    }
    void (async () => {
      const server = build();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      response.on('close', () => {
        void transport.close();
        void server.close();
      });
      try {
        const body = await readJson(request);
        await server.connect(transport);
        await transport.handleRequest(request, response, body);
      } catch {
        if (!response.headersSent)
          response
            .writeHead(400, { 'content-type': 'application/json' })
            .end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }));
      }
    })();
  });
}

/** Starts a server on PORT (default 3000) and logs where it listens. */
export function listen(name: string, build: () => McpServer): void {
  const port = Number(process.env.PORT ?? 3000);
  serveMcp(build).listen(port, () => console.log(`${name} MCP server on http://localhost:${port}/mcp`));
}
