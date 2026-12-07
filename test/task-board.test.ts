import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { buildServer } from '../servers/task-board/src/server.ts';
import { TaskStore, type Task } from '../servers/task-board/src/store.ts';
import { defaultModeOf } from '../tools/lib/servers.ts';
import { call, connect, startServer } from './helpers.ts';

describe('task-board MCP server', () => {
  const store = new TaskStore(() => new Date('2026-12-07T12:00:00.000Z'));
  let server: Awaited<ReturnType<typeof startServer>>;
  let client: Client;
  beforeAll(async () => {
    server = await startServer(() => buildServer(store));
    client = await connect(server.url);
  });
  afterAll(async () => {
    await client.close();
    await server.close();
  });

  it('declares one tool per kind of side effect', async () => {
    const { tools } = await client.listTools();
    const modes = Object.fromEntries(tools.map((tool) => [tool.name, defaultModeOf(tool.annotations ?? {})]));
    expect(modes).toEqual({
      list_tasks: 'run',
      add_task: 'run',
      complete_task: 'run', // the package's toolPolicy tightens this to ask
      delete_task: 'ask (critical)',
    });
  });

  it('adds, completes and deletes a task, keeping state between requests', async () => {
    const { task } = await call<{ task: Task }>(client, 'add_task', { title: 'Send renewal notice', dueDate: '2026-12-15' });
    expect(task).toMatchObject({ id: 'T-1', done: false, dueDate: '2026-12-15' });
    expect((await call<{ tasks: Task[] }>(client, 'list_tasks', {})).tasks).toHaveLength(1);

    const first = await call<{ task: Task }>(client, 'complete_task', { id: 'T-1' });
    const again = await call<{ task: Task }>(client, 'complete_task', { id: 'T-1' });
    expect(first.task.done).toBe(true);
    expect(again.task.completedAt).toBe(first.task.completedAt);
    expect((await call<{ tasks: Task[] }>(client, 'list_tasks', {})).tasks).toHaveLength(0);
    expect((await call<{ tasks: Task[] }>(client, 'list_tasks', { status: 'done' })).tasks).toHaveLength(1);

    await call(client, 'delete_task', { id: 'T-1' });
    expect((await call<{ tasks: Task[] }>(client, 'list_tasks', { status: 'all' })).tasks).toHaveLength(0);
  });

  it('answers an unknown id with a tool error that says what to do', async () => {
    const result = await client.callTool({ name: 'delete_task', arguments: { id: 'T-99' } });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('List the tasks');
  });

  it('rejects an empty title before it reaches the store', async () => {
    const result = await client.callTool({ name: 'add_task', arguments: { title: '   ' } });
    expect(result.isError).toBe(true);
  });
});
