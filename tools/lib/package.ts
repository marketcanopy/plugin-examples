/**
 * Reads and checks a Market Canopy plugin package: an Agent Plugins 1.0
 * directory with a `plugin.json`, optional `skills/`, an optional `mcp.json`
 * and the Canopy extension in `com.marketcanopy/contributions.json`.
 *
 * The rules are the ones Market Canopy applies when it imports a package or
 * syncs it from GitHub or npm. Passing here means the package will parse
 * there; the platform's review then also reads each server, screens the
 * content and runs your test prompts.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parseDocument } from 'yaml';
import { z } from 'zod';

export const PLUGIN_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
export const MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
export const CONTRIBUTIONS_PATH = 'com.marketcanopy/contributions.json';
export const LIMITS = { files: 256, fileBytes: 262_144, totalBytes: 2_097_152 } as const;

export type PackageFiles = Record<string, string>;
export type Severity = 'error' | 'unsupported' | 'warning';
export interface Issue {
  path: string;
  severity: Severity;
  message: string;
}

export interface Skill {
  name: string;
  description: string;
  body: string;
  triggers: string[];
  nonTriggers: string[];
  resources: string[];
}

export interface Server {
  key: string;
  url: string;
  auth: 'user-oauth' | 'none';
  label: string;
}

export interface Evaluation {
  name: string;
  skill: string;
  passed: boolean;
  failures: string[];
}

export interface PackageReport {
  name: string;
  version: string | null;
  digest: string;
  skills: Skill[];
  servers: Server[];
  evaluations: Evaluation[];
  /** The package's stricter modes, keyed <server>.<tool>. */
  toolPolicy: Record<string, 'ask' | 'deny'>;
  issues: Issue[];
  /** True when nothing would stop Market Canopy importing the package. */
  ok: boolean;
}

/** A server key is one segment of a tool key: `plugin.<plugin>.<server>.<tool>`. */
const SERVER_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const SKILL_NAME = /^(?!.*--)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PLUGIN_NAME = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

const manifestSchema = z.object({
  $schema: z.literal(PLUGIN_SCHEMA),
  name: z.string().min(1).max(64).regex(PLUGIN_NAME, 'name is lowercase letters, digits, dots and hyphens'),
  version: z.string().optional(),
  description: z.string().optional(),
  author: z
    .object({ name: z.string().optional(), email: z.string().optional(), url: z.string().optional() })
    .strict()
    .optional(),
  homepage: z.string().optional(),
  repository: z.string().optional(),
  license: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});

const skillHeaderSchema = z.object({
  name: z.string().min(1).max(64).regex(SKILL_NAME, 'name is lowercase words joined by single hyphens'),
  description: z.string().trim().min(1).max(1024),
  license: z.string().optional(),
  compatibility: z.string().min(1).max(500).optional(),
  metadata: z.record(z.string(), z.string()).optional(),
  'allowed-tools': z.string().optional(),
  'disable-model-invocation': z.boolean().optional(),
});

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}
const httpsUrl = z.string().max(2048).refine(isHttpsUrl, 'must be an https URL without userinfo or fragment');

const listingSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    shortDescription: z.string().trim().min(1).max(160),
    longDescription: z.string().trim().max(4000).optional(),
    category: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'category is a kebab-case slug')
      .optional(),
    logo: z.string().min(1).max(240).regex(/\.svg$/i, 'logo is a package-relative .svg file').optional(),
    logoUrl: httpsUrl.optional(),
    brandColor: z.string().regex(/^#[0-9a-f]{6}$/i, 'brandColor is a #rrggbb color').optional(),
    developerName: z.string().trim().min(1).max(120),
    websiteUrl: httpsUrl.optional(),
    privacyPolicyUrl: httpsUrl.optional(),
    termsUrl: httpsUrl.optional(),
  })
  .strict();

const connectionSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    auth: z.enum(['user-oauth', 'none']).default('user-oauth'),
    scope: z.enum(['person', 'organization']).default('person'),
    scopes: z.array(z.string().min(1).max(200)).max(50).default([]),
  })
  .strict();

const toolPolicySchema = z
  .object({ mode: z.enum(['ask', 'deny']).optional(), customerFreeText: z.literal(true).optional() })
  .strict()
  .refine((value) => value.mode !== undefined || value.customerFreeText !== undefined, 'set mode or customerFreeText');

/**
 * Sections this checker reads in full, and the advanced ones (roles, apps,
 * runtimes, site blocks) it leaves to the platform's own checks.
 */
const contributionsSchema = z
  .object({
    schemaVersion: z.literal(2),
    listing: listingSchema.optional(),
    connections: z.record(z.string(), connectionSchema).default({}),
    toolPolicy: z.record(z.string(), toolPolicySchema).default({}),
    evaluations: z.array(z.string()).default([]),
    nativeTools: z.array(z.unknown()).optional(),
    skills: z.record(z.string(), z.unknown()).optional(),
    hostRequirements: z.array(z.string()).optional(),
    roles: z.record(z.string(), z.unknown()).optional(),
    apps: z.array(z.unknown()).optional(),
    navigation: z.array(z.unknown()).optional(),
    fileHandlers: z.array(z.unknown()).optional(),
    runtime: z.unknown().optional(),
    siteBlocks: z.unknown().optional(),
  })
  .strict();

const evaluationSchema = z
  .object({
    name: z.string().min(1),
    skill: z.string().min(1),
    requiredInstructionText: z.array(z.string()).default([]),
    forbiddenInstructionText: z.array(z.string()).default([]),
    expectedResources: z.array(z.string()).default([]),
  })
  .strict();

/** The digest Market Canopy records for a package: sha256 over its sorted files. */
export function packageDigest(files: PackageFiles): string {
  const entries = Object.keys(files)
    .sort()
    .map((path) => [path, files[path]]);
  return createHash('sha256').update(JSON.stringify(entries), 'utf8').digest('hex');
}

/** Paths are relative, forward-slashed, and safe on every operating system. */
export function unsafePathReason(path: string): string | null {
  if (!path || path.length > 240) return 'path is empty or longer than 240 characters';
  if (path.includes('\\') || path.startsWith('/') || path.includes(':')) return 'path must be relative with forward slashes';
  if ([...path].some((character) => character.charCodeAt(0) < 32)) return 'path has a control character';
  for (const part of path.split('/')) {
    if (!part || part === '.' || part === '..') return 'path has an empty, "." or ".." segment';
    if (/[. ]$/.test(part)) return 'a path segment ends with a dot or space';
    if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)) return 'a path segment is a reserved Windows name';
  }
  return null;
}

/** Reads every file under `root` as text, the way Market Canopy reads a package. */
export async function readPackageDirectory(root: string): Promise<PackageFiles> {
  const files: PackageFiles = {};
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files[relative(root, full).split(sep).join('/')] = await readFile(full, 'utf8');
    }
  };
  if (!(await stat(root)).isDirectory()) throw new Error(`${root} is not a directory`);
  await walk(root);
  return files;
}

function phrases(metadata: Record<string, string> | undefined, key: string): string[] {
  const list = (metadata?.[key] ?? '')
    .split('|')
    .map((phrase) => phrase.trim())
    .filter(Boolean);
  if (list.length > 40) throw new Error(`${key}: at most 40 phrases`);
  if (list.some((phrase) => phrase.length > 120)) throw new Error(`${key}: each phrase is at most 120 characters`);
  return list;
}

function zodMessage(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
}

/** Parses one `skills/<name>/SKILL.md`. */
export function parseSkill(source: string, directoryName: string, resources: string[]): Skill {
  const match = /^(?:﻿)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(source);
  if (!match) throw new Error('SKILL.md starts with YAML frontmatter between --- lines');
  const document = parseDocument(match[1] ?? '', { schema: 'core', uniqueKeys: true });
  if (document.errors.length || document.warnings.length) throw new Error('the frontmatter is not valid YAML');
  const parsed = skillHeaderSchema.safeParse(document.toJS({ maxAliasCount: 0 }));
  if (!parsed.success) throw new Error(zodMessage(parsed.error));
  const header = parsed.data;
  if (header['disable-model-invocation']) throw new Error('disable-model-invocation is not supported: Canopy loads skills itself');
  if (header.name !== directoryName) throw new Error(`name "${header.name}" must match its folder "${directoryName}"`);
  const body = match[2] ?? '';
  if (!body.trim()) throw new Error('the instructions under the frontmatter are empty');
  return {
    name: header.name,
    description: header.description,
    body,
    triggers: phrases(header.metadata, 'canopy-triggers'),
    nonTriggers: phrases(header.metadata, 'canopy-non-triggers'),
    resources,
  };
}

/** Checks a package's files. Every problem is reported; none hides another. */
export function checkPackage(files: PackageFiles): PackageReport {
  const issues: Issue[] = [];
  const error = (path: string, message: string): void => void issues.push({ path, severity: 'error', message });

  const paths = Object.keys(files);
  if (paths.length > LIMITS.files) error('(package)', `at most ${LIMITS.files} files`);
  let total = 0;
  const lower = new Set<string>();
  for (const path of paths) {
    const reason = unsafePathReason(path);
    if (reason) error(path, reason);
    if (lower.has(path.toLowerCase())) error(path, 'two paths differ only by case');
    lower.add(path.toLowerCase());
    const text = files[path] ?? '';
    const bytes = Buffer.byteLength(text);
    total += bytes;
    if (bytes > LIMITS.fileBytes) error(path, `a file is at most ${LIMITS.fileBytes} bytes`);
    if (text.includes('\0')) error(path, 'binary files are not read; ship text only (SVG for a logo)');
  }
  if (total > LIMITS.totalBytes) error('(package)', `the package is at most ${LIMITS.totalBytes} bytes`);

  // plugin.json
  let name = '';
  let version: string | null = null;
  let contributionsPath: string | null = null;
  const manifestText = files['plugin.json'];
  if (manifestText === undefined) error('plugin.json', 'missing: every package has a plugin.json at its root');
  else {
    try {
      const raw = z.record(z.string(), z.unknown()).parse(JSON.parse(manifestText));
      const known = new Set(Object.keys(manifestSchema.shape));
      for (const key of Object.keys(raw))
        if (!known.has(key)) issues.push({ path: `plugin.json:${key}`, severity: 'warning', message: 'unknown field, ignored' });
      const manifest = manifestSchema.safeParse(raw);
      if (!manifest.success) error('plugin.json', zodMessage(manifest.error));
      else {
        name = manifest.data.name;
        version = manifest.data.version ?? null;
        const canopy = manifest.data.extensions?.['com.marketcanopy'];
        if (canopy !== undefined) {
          const reference = z.object({ contributions: z.string() }).strict().safeParse(canopy);
          if (!reference.success) error('plugin.json:extensions', 'com.marketcanopy takes only { "contributions": "./com.marketcanopy/contributions.json" }');
          else contributionsPath = reference.data.contributions.replace(/^\.\//, '');
        }
      }
    } catch (cause) {
      error('plugin.json', cause instanceof Error ? cause.message : 'not valid JSON');
    }
  }

  // skills/<name>/SKILL.md
  const skills: Skill[] = [];
  for (const path of paths) {
    const match = /^skills\/([^/]+)\/SKILL\.md$/.exec(path);
    if (!match) continue;
    const folder = match[1] ?? '';
    const prefix = `skills/${folder}/`;
    const resources = paths.filter((other) => other.startsWith(prefix) && other !== path).map((other) => other.slice(prefix.length));
    try {
      skills.push(parseSkill(files[path] ?? '', folder, resources));
      if (resources.some((resource) => resource.startsWith('scripts/')))
        issues.push({ path, severity: 'unsupported', message: 'bundled scripts are kept but never run' });
      if (/^\s*!`/m.test(files[path] ?? ''))
        issues.push({ path, severity: 'unsupported', message: 'shell expansion (!`...`) is not run; the text stays literal' });
    } catch (cause) {
      error(path, cause instanceof Error ? cause.message : 'invalid skill');
    }
  }
  for (const path of paths)
    if (path.startsWith('skills/') && !/^skills\/[^/]+\//.test(path)) error(path, 'a skill lives in its own folder: skills/<name>/SKILL.md');

  // mcp.json
  const serverUrls = new Map<string, string>();
  const mcpText = files['mcp.json'];
  if (mcpText !== undefined) {
    try {
      const config = z
        .object({ $schema: z.literal(MCP_SCHEMA), mcpServers: z.record(z.string(), z.unknown()) })
        .strict()
        .parse(JSON.parse(mcpText));
      for (const [key, value] of Object.entries(config.mcpServers)) {
        const path = `mcp.json:${key}`;
        if (!SERVER_KEY.test(key)) {
          error(path, 'server keys are letters, digits, hyphen or underscore (at most 64)');
          continue;
        }
        const type = z.object({ type: z.string() }).safeParse(value);
        if (!type.success) {
          error(path, 'each server has a "type"');
          continue;
        }
        if (type.data.type === 'stdio' || type.data.type === 'sse') {
          issues.push({ path, severity: 'unsupported', message: `${type.data.type} servers do not run in Market Canopy; use "streamable-http"` });
          continue;
        }
        const server = z
          .object({ type: z.literal('streamable-http'), url: z.string(), headers: z.record(z.string(), z.string()).default({}) })
          .strict()
          .safeParse(value);
        if (!server.success) {
          error(path, zodMessage(server.error));
          continue;
        }
        if (!isHttpsUrl(server.data.url)) error(path, 'the url is https, with no user:password@ and no #fragment');
        if (Object.keys(server.data.headers).some((header) => /authorization|cookie|token|secret|api.?key/i.test(header)))
          error(path, 'credentials never go in a package: people connect with their own sign-in');
        serverUrls.set(key, server.data.url);
      }
    } catch (cause) {
      error('mcp.json', cause instanceof z.ZodError ? zodMessage(cause) : cause instanceof Error ? cause.message : 'invalid');
    }
  }

  // com.marketcanopy/contributions.json
  const servers: Server[] = [];
  const evaluations: Evaluation[] = [];
  const toolPolicy: Record<string, 'ask' | 'deny'> = {};
  let connections: z.infer<typeof contributionsSchema>['connections'] = {};
  if (contributionsPath !== null) {
    const text = files[contributionsPath];
    if (text === undefined) error(contributionsPath, 'plugin.json points here, but the file is missing');
    else {
      try {
        const parsed = contributionsSchema.safeParse(JSON.parse(text));
        if (!parsed.success) error(contributionsPath, zodMessage(parsed.error));
        else {
          const contributions = parsed.data;
          connections = contributions.connections;
          if (!contributions.listing)
            issues.push({ path: `${contributionsPath}:listing`, severity: 'warning', message: 'no listing: the plugin pages show only its name' });
          if (contributions.listing?.logo && files[contributions.listing.logo] === undefined)
            error(`${contributionsPath}:listing.logo`, `${contributions.listing.logo} is not in the package`);
          for (const key of Object.keys(contributions.connections))
            if (!serverUrls.has(key)) error(`${contributionsPath}:connections.${key}`, `no server "${key}" in mcp.json`);
          for (const [toolKey, policy] of Object.entries(contributions.toolPolicy)) {
            if (policy.mode) toolPolicy[toolKey] = policy.mode;
            const [server, tool, ...rest] = toolKey.split('.');
            if (!server || !tool || rest.length) error(`${contributionsPath}:toolPolicy.${toolKey}`, 'keys are <server>.<tool>');
            else if (!serverUrls.has(server)) error(`${contributionsPath}:toolPolicy.${toolKey}`, `no server "${server}" in mcp.json`);
          }
          for (const path of contributions.evaluations) {
            const fixture = files[path.replace(/^\.\//, '')];
            if (fixture === undefined) {
              error(`${contributionsPath}:evaluations`, `${path} is not in the package`);
              continue;
            }
            const test = evaluationSchema.safeParse(JSON.parse(fixture));
            if (!test.success) {
              error(path, zodMessage(test.error));
              continue;
            }
            const skill = skills.find((candidate) => candidate.name === test.data.skill);
            const failures = [
              ...(skill ? [] : [`no skill "${test.data.skill}"`]),
              ...test.data.requiredInstructionText.filter((part) => !skill?.body.includes(part)).map((part) => `missing "${part}"`),
              ...test.data.forbiddenInstructionText.filter((part) => skill?.body.includes(part)).map((part) => `must not say "${part}"`),
              ...test.data.expectedResources.filter((part) => !skill?.resources.includes(part)).map((part) => `no resource ${part}`),
            ];
            evaluations.push({ name: test.data.name, skill: test.data.skill, passed: failures.length === 0, failures });
            if (failures.length) error(path, `evaluation "${test.data.name}" failed: ${failures.join(', ')}`);
          }
        }
      } catch (cause) {
        error(contributionsPath, cause instanceof Error ? cause.message : 'not valid JSON');
      }
    }
  } else if (files[CONTRIBUTIONS_PATH] !== undefined) {
    issues.push({ path: 'plugin.json', severity: 'warning', message: `${CONTRIBUTIONS_PATH} exists but plugin.json does not point to it, so it is ignored` });
  }

  for (const [key, url] of serverUrls) {
    const connection = connections[key];
    servers.push({ key, url, auth: connection?.auth ?? 'user-oauth', label: connection?.label ?? key });
  }
  if (!skills.length && !servers.length) error('(package)', 'a plugin brings at least one skill or one mcp.json server');

  return {
    name,
    version,
    digest: packageDigest(files),
    skills,
    servers,
    evaluations,
    toolPolicy,
    issues,
    ok: !issues.some((issue) => issue.severity !== 'warning'),
  };
}
