/**
 * Reads each `mcp.json` server the way Market Canopy's review does before it
 * approves a revision: it connects, lists the tools and checks that every
 * tool says what it does to the world, through its MCP annotations.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Issue, Server } from './package.ts';

export interface ServerTool {
  name: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  openWorldHint?: boolean;
  /** How Market Canopy runs it before anyone changes the setting. */
  defaultMode: 'run' | 'ask' | 'ask (critical)';
}

export interface ServerReport {
  key: string;
  url: string;
  tools: ServerTool[];
  issues: Issue[];
}

/**
 * Market Canopy's default for a tool, from its annotations: a read runs, an
 * internal write (not destructive, not open world) runs, anything else asks,
 * and a destructive tool asks as a critical action.
 */
export function defaultModeOf(annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean }): ServerTool['defaultMode'] {
  if (annotations.readOnlyHint === true) return 'run';
  if (annotations.destructiveHint === true) return 'ask (critical)';
  if (annotations.destructiveHint === false && annotations.openWorldHint === false) return 'run';
  return 'ask';
}

export async function readServer(server: Server, options: { url?: string; token?: string } = {}): Promise<ServerReport> {
  const url = options.url ?? server.url;
  const issues: Issue[] = [];
  const path = `mcp.json:${server.key}`;
  const client = new Client({ name: 'plugin-examples-validate', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    ...(options.token ? { requestInit: { headers: { Authorization: `Bearer ${options.token}` } } } : {}),
  });
  try {
    await client.connect(transport);
    const tools: ServerTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : {});
      for (const tool of page.tools) {
        const annotations = tool.annotations ?? {};
        for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const)
          if (typeof annotations[hint] !== 'boolean')
            issues.push({ path: `${path}.${tool.name}`, severity: 'error', message: `annotations.${hint} must be true or false` });
        if (tool.inputSchema?.type !== 'object')
          issues.push({ path: `${path}.${tool.name}`, severity: 'error', message: 'inputSchema is a JSON Schema object' });
        if (!tool.description?.trim())
          issues.push({ path: `${path}.${tool.name}`, severity: 'warning', message: 'no description: the model picks tools by their descriptions' });
        tools.push({
          name: tool.name,
          ...(annotations.readOnlyHint !== undefined ? { readOnlyHint: annotations.readOnlyHint } : {}),
          ...(annotations.destructiveHint !== undefined ? { destructiveHint: annotations.destructiveHint } : {}),
          ...(annotations.openWorldHint !== undefined ? { openWorldHint: annotations.openWorldHint } : {}),
          defaultMode: defaultModeOf(annotations),
        });
      }
      cursor = page.nextCursor;
    } while (cursor);
    if (!tools.length) issues.push({ path, severity: 'warning', message: 'the server lists no tools' });
    return { key: server.key, url, tools, issues };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    issues.push({
      path,
      severity: 'error',
      message: /401/.test(message)
        ? `the server asks for a sign-in; pass --token ${server.key}=<token> to read it`
        : `could not read the server at ${url}: ${message}`,
    });
    return { key: server.key, url, tools: [], issues };
  } finally {
    await client.close().catch(() => undefined);
  }
}
