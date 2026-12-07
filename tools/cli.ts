/**
 * npm run new      -- plugins/<name>
 * npm run validate -- plugins/<name> [more dirs] [--live] [--server <key>=<url>] [--token <key>=<token>]
 * npm run pack     -- plugins/<name> [--out dist]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { CONTRIBUTIONS_PATH, MCP_SCHEMA, PLUGIN_SCHEMA, checkPackage, readPackageDirectory, type Issue } from './lib/package.ts';
import { readServer } from './lib/servers.ts';

function pairs(args: string[], flag: string): Map<string, string> {
  const found = new Map<string, string>();
  args.forEach((arg, index) => {
    if (arg !== flag) return;
    const [key, ...rest] = (args[index + 1] ?? '').split('=');
    if (key && rest.length) found.set(key, rest.join('='));
  });
  return found;
}

function positional(args: string[]): string[] {
  const valued = new Set(['--server', '--token', '--out']);
  return args.filter((arg, index) => !arg.startsWith('--') && !valued.has(args[index - 1] ?? ''));
}

function printIssues(issues: Issue[]): void {
  for (const issue of issues) console.log(`  ${issue.severity.padEnd(11)} ${issue.path}: ${issue.message}`);
}

async function scaffold(directory: string): Promise<void> {
  const name = basename(directory);
  await mkdir(directory); // fails on an existing directory: never overwrite work
  await mkdir(join(directory, 'skills', name), { recursive: true });
  await mkdir(join(directory, 'com.marketcanopy'));
  const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  await writeFile(
    join(directory, 'plugin.json'),
    json({
      $schema: PLUGIN_SCHEMA,
      name,
      version: '0.1.0',
      description: 'One sentence on what this plugin does.',
      license: 'MIT',
      extensions: { 'com.marketcanopy': { contributions: `./${CONTRIBUTIONS_PATH}` } },
    }),
  );
  await writeFile(
    join(directory, CONTRIBUTIONS_PATH),
    json({
      schemaVersion: 2,
      listing: { displayName: name, shortDescription: 'One sentence people see in Browse.', developerName: 'Your company' },
      connections: {},
      toolPolicy: {},
      evaluations: [],
    }),
  );
  await writeFile(
    join(directory, 'skills', name, 'SKILL.md'),
    `---\nname: ${name}\ndescription: Use when ... (say when Canopy should follow this procedure).\n---\n\n# ${name}\n\n1. What to collect first.\n2. The steps, in order, naming the tools to call.\n3. What to check before saying it is done.\n\nIf something fails, say what failed. Never report a change that no tool confirmed.\n`,
  );
  console.log(`Created ${directory}. To add a server, write mcp.json with "$schema": "${MCP_SCHEMA}".`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const directories = positional(args);
  if (!command || !['new', 'validate', 'pack'].includes(command) || directories.length === 0) {
    console.error('Usage: npm run <new|validate|pack> -- <plugin directory>... [--live] [--server key=url] [--token key=token] [--out dir]');
    process.exitCode = 2;
    return;
  }
  if (command === 'new') {
    for (const directory of directories) await scaffold(resolve(directory));
    return;
  }
  const overrides = pairs(args, '--server');
  const tokens = pairs(args, '--token');
  let failed = false;
  for (const directory of directories) {
    const files = await readPackageDirectory(resolve(directory));
    const report = checkPackage(files);
    const issues = [...report.issues];
    console.log(`\n${report.name || directory}${report.version ? ` ${report.version}` : ''}  sha256:${report.digest.slice(0, 12)}`);
    console.log(`  skills:      ${report.skills.map((skill) => skill.name).join(', ') || 'none'}`);
    console.log(`  servers:     ${report.servers.map((server) => `${server.key} (${server.auth})`).join(', ') || 'none'}`);
    if (report.evaluations.length)
      console.log(`  evaluations: ${report.evaluations.filter((test) => test.passed).length}/${report.evaluations.length} passed`);
    if (args.includes('--live')) {
      for (const server of report.servers) {
        const url = overrides.get(server.key);
        const token = tokens.get(server.key);
        const live = await readServer(server, { ...(url ? { url } : {}), ...(token ? { token } : {}) });
        issues.push(...live.issues);
        for (const tool of live.tools) {
          const policy = report.toolPolicy[`${server.key}.${tool.name}`];
          console.log(`  tool:        ${server.key}.${tool.name} -> ${policy ? `${policy} (toolPolicy)` : tool.defaultMode}`);
        }
      }
    }
    printIssues(issues);
    const ok = !issues.some((issue) => issue.severity !== 'warning');
    console.log(ok ? '  OK' : '  FAILED');
    if (!ok) {
      failed = true;
      continue;
    }
    if (command === 'pack') {
      const outIndex = args.indexOf('--out');
      const out = resolve(outIndex >= 0 ? (args[outIndex + 1] ?? 'dist') : 'dist');
      await mkdir(out, { recursive: true });
      const target = join(out, `${report.name}-${report.version ?? '0.0.0'}.json`);
      const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
      await writeFile(target, `${JSON.stringify({ format: 'canopy-portable-files-v1', digest: report.digest, files: sorted }, null, 2)}\n`);
      console.log(`  packed:      ${target}`);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
