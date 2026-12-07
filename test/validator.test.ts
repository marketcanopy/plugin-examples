import { describe, expect, it } from 'vitest';
import { MCP_SCHEMA, PLUGIN_SCHEMA, checkPackage, packageDigest, type PackageFiles } from '../tools/lib/package.ts';
import { defaultModeOf } from '../tools/lib/servers.ts';

const manifest = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    $schema: PLUGIN_SCHEMA,
    name: 'demo',
    version: '1.0.0',
    extensions: { 'com.marketcanopy': { contributions: './com.marketcanopy/contributions.json' } },
    ...extra,
  });
const skill = (name = 'demo', body = '\nDo the thing.\n'): string => `---\nname: ${name}\ndescription: Use when testing.\n---\n${body}`;
const contributions = (value: Record<string, unknown> = {}): string =>
  JSON.stringify({ schemaVersion: 2, listing: { displayName: 'Demo', shortDescription: 'A demo.', developerName: 'Us' }, ...value });
const server = (url = 'https://mcp.example.com/mcp', extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ $schema: MCP_SCHEMA, mcpServers: { api: { type: 'streamable-http', url, ...extra } } });

function messages(files: PackageFiles): string[] {
  return checkPackage(files)
    .issues.filter((issue) => issue.severity !== 'warning')
    .map((issue) => `${issue.path}: ${issue.message}`);
}

const base = (): PackageFiles => ({
  'plugin.json': manifest(),
  'com.marketcanopy/contributions.json': contributions(),
  'skills/demo/SKILL.md': skill(),
});

describe('checkPackage', () => {
  it('accepts a minimal skills-only package', () => {
    expect(messages(base())).toEqual([]);
  });

  it('requires a plugin.json with the Agent Plugins schema', () => {
    expect(messages({ 'skills/demo/SKILL.md': skill() })).toEqual(['plugin.json: missing: every package has a plugin.json at its root']);
    expect(messages({ ...base(), 'plugin.json': manifest({ $schema: 'https://example.com' }) })[0]).toMatch(/\$schema/);
    expect(messages({ ...base(), 'plugin.json': manifest({ name: 'Demo Plugin' }) })[0]).toMatch(/name/);
  });

  it('requires a skill name that matches its folder, and instructions', () => {
    expect(messages({ ...base(), 'skills/demo/SKILL.md': skill('other') })[0]).toMatch(/must match its folder/);
    expect(messages({ ...base(), 'skills/demo/SKILL.md': skill('demo', '\n  \n') })[0]).toMatch(/empty/);
    expect(messages({ ...base(), 'skills/demo/SKILL.md': 'No frontmatter' })[0]).toMatch(/frontmatter/);
  });

  it('refuses disable-model-invocation', () => {
    const source = '---\nname: demo\ndescription: x\ndisable-model-invocation: true\n---\nBody\n';
    expect(messages({ ...base(), 'skills/demo/SKILL.md': source })[0]).toMatch(/disable-model-invocation/);
  });

  it('accepts an https streamable-http server and refuses everything else', () => {
    expect(messages({ ...base(), 'mcp.json': server() })).toEqual([]);
    expect(messages({ ...base(), 'mcp.json': server('http://mcp.example.com/mcp') })[0]).toMatch(/https/);
    expect(messages({ ...base(), 'mcp.json': server(undefined, { headers: { Authorization: 'Bearer x' } }) })[0]).toMatch(/credentials/);
    const stdio = JSON.stringify({ $schema: MCP_SCHEMA, mcpServers: { local: { type: 'stdio', command: 'node' } } });
    expect(checkPackage({ ...base(), 'mcp.json': stdio }).issues[0]?.severity).toBe('unsupported');
    const badKey = JSON.stringify({ $schema: MCP_SCHEMA, mcpServers: { 'my.api': { type: 'streamable-http', url: 'https://a.example.com' } } });
    expect(messages({ ...base(), 'mcp.json': badKey })[0]).toMatch(/server keys/);
  });

  it('ties connections and toolPolicy to servers in mcp.json', () => {
    const files = { ...base(), 'mcp.json': server() };
    expect(messages({ ...files, 'com.marketcanopy/contributions.json': contributions({ connections: { other: { label: 'X' } } }) })[0]).toMatch(/no server "other"/);
    expect(messages({ ...files, 'com.marketcanopy/contributions.json': contributions({ toolPolicy: { 'api.delete': { mode: 'allow' } } }) })[0]).toMatch(/mode/);
    expect(messages({ ...files, 'com.marketcanopy/contributions.json': contributions({ toolPolicy: { 'api.delete': { mode: 'deny' } } }) })).toEqual([]);
    expect(messages({ ...files, 'com.marketcanopy/contributions.json': contributions({ unknown: true }) })[0]).toMatch(/unknown|Unrecognized/i);
  });

  it('runs evaluations against the skill text', () => {
    const files = {
      ...base(),
      'com.marketcanopy/contributions.json': contributions({ evaluations: ['evals/a.json'] }),
      'evals/a.json': JSON.stringify({ name: 'says the thing', skill: 'demo', requiredInstructionText: ['the thing', 'not there'] }),
    };
    const report = checkPackage(files);
    expect(report.evaluations).toEqual([{ name: 'says the thing', skill: 'demo', passed: false, failures: ['missing "not there"'] }]);
    expect(report.ok).toBe(false);
  });

  it('refuses unsafe paths and binary files', () => {
    expect(messages({ ...base(), 'skills/demo/../x.md': 'x' }).join()).toMatch(/segment/);
    expect(messages({ ...base(), 'skills/demo/aux.md': 'x' }).join()).toMatch(/reserved/);
    expect(messages({ ...base(), 'logo.png': 'a\0b' }).join()).toMatch(/binary/);
  });

  it('needs at least one skill or server', () => {
    expect(messages({ 'plugin.json': manifest(), 'com.marketcanopy/contributions.json': contributions() })).toContain(
      '(package): a plugin brings at least one skill or one mcp.json server',
    );
  });

  it('computes the digest from sorted paths, independent of read order', () => {
    expect(packageDigest({ b: '2', a: '1' })).toBe(packageDigest({ a: '1', b: '2' }));
    expect(packageDigest({ a: '1' })).not.toBe(packageDigest({ a: '2' }));
  });
});

describe('defaultModeOf', () => {
  it('follows the annotations the way Market Canopy does', () => {
    expect(defaultModeOf({ readOnlyHint: true })).toBe('run');
    expect(defaultModeOf({ destructiveHint: false, openWorldHint: false })).toBe('run');
    expect(defaultModeOf({ destructiveHint: false, openWorldHint: true })).toBe('ask');
    expect(defaultModeOf({})).toBe('ask');
    expect(defaultModeOf({ destructiveHint: true })).toBe('ask (critical)');
  });
});
