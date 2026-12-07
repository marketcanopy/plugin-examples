import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer as buildBusinessDays } from '../servers/business-days/src/server.ts';
import { buildServer as buildTaskBoard } from '../servers/task-board/src/server.ts';
import { TaskStore } from '../servers/task-board/src/store.ts';
import { checkPackage, readPackageDirectory } from '../tools/lib/package.ts';
import { readServer } from '../tools/lib/servers.ts';
import { startServer } from './helpers.ts';

const PLUGINS = resolve(import.meta.dirname, '../plugins');
const names = readdirSync(PLUGINS);

describe('every example package', () => {
  it.each(names)('%s passes the package checks with no warnings', async (name) => {
    const report = checkPackage(await readPackageDirectory(resolve(PLUGINS, name)));
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.name).toBe(name);
    expect(report.evaluations.length).toBeGreaterThan(0);
    expect(report.evaluations.every((test) => test.passed)).toBe(true);
  });
});

describe('each package against its own server', () => {
  const servers: Record<string, Awaited<ReturnType<typeof startServer>>> = {};
  beforeAll(async () => {
    servers['business-days'] = await startServer(buildBusinessDays);
    const store = new TaskStore();
    servers['task-board'] = await startServer(() => buildTaskBoard(store));
  });
  afterAll(async () => Promise.all(Object.values(servers).map((server) => server.close())));

  it.each(['business-days', 'task-board'])('%s: every tool its package names exists and is annotated', async (name) => {
    const files = await readPackageDirectory(resolve(PLUGINS, name));
    const report = checkPackage(files);
    for (const server of report.servers) {
      const live = await readServer(server, { url: servers[name]!.url });
      expect(live.issues).toEqual([]);
      const toolNames = live.tools.map((tool) => tool.name);
      const policy = JSON.parse(files['com.marketcanopy/contributions.json']!).toolPolicy ?? {};
      for (const key of Object.keys(policy)) expect(toolNames).toContain(key.split('.')[1]);
      const skill = report.skills.map((item) => item.body).join('\n');
      for (const [, tool] of skill.matchAll(/`([a-z_]+)`/g)) if (tool?.includes('_')) expect(toolNames).toContain(tool);
    }
  });
});
