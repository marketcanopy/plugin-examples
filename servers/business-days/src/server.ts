import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { addBusinessDays, countBusinessDays, federalHolidays } from './calendar.ts';

/** Pure calculations: they read nothing, write nothing and reach nothing outside. */
const READS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('A calendar date, YYYY-MM-DD');

function answer<T extends Record<string, unknown>>(value: T, text: string) {
  return { content: [{ type: 'text' as const, text }], structuredContent: value };
}

function failure(error: unknown) {
  return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] };
}

export function buildServer(): McpServer {
  const server = new McpServer({ name: 'business-days', version: '1.0.0' });

  server.registerTool(
    'add_business_days',
    {
      title: 'Add business days',
      description:
        'The date a number of US business days after (or, with a negative number, before) a start date. Weekends and observed US federal holidays are skipped; the start date itself is not counted.',
      inputSchema: { start: date, days: z.number().int().min(-3650).max(3650).describe('Business days to move; negative goes back') },
      outputSchema: {
        date: z.string(),
        holidaysSkipped: z.array(z.object({ name: z.string(), date: z.string(), observed: z.string() })),
      },
      annotations: READS,
    },
    ({ start, days }) => {
      try {
        const result = addBusinessDays(start, days);
        const skipped = result.holidaysSkipped.map((holiday) => holiday.name).join(', ');
        return answer(result, `${days} business days from ${start} is ${result.date}.${skipped ? ` Skipped: ${skipped}.` : ''}`);
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'count_business_days',
    {
      title: 'Count business days',
      description: 'How many US business days fall after the start date, up to and including the end date. Negative when the end is before the start.',
      inputSchema: { start: date, end: date },
      outputSchema: { businessDays: z.number().int() },
      annotations: READS,
    },
    ({ start, end }) => {
      try {
        const businessDays = countBusinessDays(start, end);
        return answer({ businessDays }, `${businessDays} business days from ${start} to ${end}.`);
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    'list_holidays',
    {
      title: 'List US federal holidays',
      description: 'The US federal holidays observed in a year, each with the day it falls on and the day offices close for it.',
      inputSchema: { year: z.number().int().min(1971).max(2199) },
      outputSchema: { holidays: z.array(z.object({ name: z.string(), date: z.string(), observed: z.string() })) },
      annotations: READS,
    },
    ({ year }) => {
      try {
        const holidays = federalHolidays(year);
        return answer({ holidays }, holidays.map((holiday) => `${holiday.observed} ${holiday.name}`).join('\n'));
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
}
