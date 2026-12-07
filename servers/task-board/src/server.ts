import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TaskStore, type Task } from './store.ts';

const task = z.object({
  id: z.string(),
  title: z.string(),
  dueDate: z.string().nullable(),
  done: z.boolean(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

function line(item: Task): string {
  return `${item.id} ${item.done ? '[done]' : '[open]'} ${item.title}${item.dueDate ? ` (due ${item.dueDate})` : ''}`;
}

function failure(error: unknown) {
  return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] };
}

/**
 * Four tools, one per kind of side effect Market Canopy tells apart. The
 * annotations decide what Canopy does before anyone changes a setting:
 * - list_tasks reads (readOnlyHint): runs.
 * - add_task and complete_task write inside the board and reach nothing
 *   outside it (destructiveHint false, openWorldHint false): run. The
 *   package's toolPolicy then tightens complete_task to ask.
 * - delete_task cannot be undone (destructiveHint true): asks, as critical.
 */
export function buildServer(store: TaskStore): McpServer {
  const server = new McpServer({ name: 'task-board', version: '1.0.0' });

  server.registerTool(
    'list_tasks',
    {
      title: 'List tasks',
      description: 'The tasks on the board. Open tasks by default; pass status "done" or "all" for the others.',
      inputSchema: { status: z.enum(['open', 'done', 'all']).default('open') },
      outputSchema: { tasks: z.array(task) },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ status }) => {
      const tasks = store.list(status);
      return {
        content: [{ type: 'text' as const, text: tasks.length ? tasks.map(line).join('\n') : `No ${status} tasks.` }],
        structuredContent: { tasks },
      };
    },
  );

  server.registerTool(
    'add_task',
    {
      title: 'Add a task',
      description: 'Adds a task to the board and returns it with its id.',
      inputSchema: {
        title: z.string().trim().min(1).max(200),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD'),
      },
      outputSchema: { task },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ title, dueDate }) => {
      const created = store.add(title, dueDate ?? null);
      return { content: [{ type: 'text' as const, text: `Added ${line(created)}` }], structuredContent: { task: created } };
    },
  );

  server.registerTool(
    'complete_task',
    {
      title: 'Complete a task',
      description: 'Marks a task done. Completing a task that is already done changes nothing.',
      inputSchema: { id: z.string().min(1) },
      outputSchema: { task },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ id }) => {
      try {
        const completed = store.complete(id);
        return { content: [{ type: 'text' as const, text: `Completed ${line(completed)}` }], structuredContent: { task: completed } };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'delete_task',
    {
      title: 'Delete a task',
      description: 'Removes a task from the board for good.',
      inputSchema: { id: z.string().min(1) },
      outputSchema: { task },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    ({ id }) => {
      try {
        const removed = store.remove(id);
        return { content: [{ type: 'text' as const, text: `Deleted ${line(removed)}` }], structuredContent: { task: removed } };
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}
