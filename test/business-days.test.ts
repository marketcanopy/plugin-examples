import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { addBusinessDays, countBusinessDays, federalHolidays } from '../servers/business-days/src/calendar.ts';
import { buildServer } from '../servers/business-days/src/server.ts';
import { call, connect, startServer } from './helpers.ts';

describe('business-days calendar', () => {
  it('lists the 2026 observed federal holidays', () => {
    expect(federalHolidays(2026).map((holiday) => holiday.observed)).toEqual([
      '2026-01-01', '2026-01-19', '2026-02-16', '2026-05-25', '2026-06-19',
      '2026-07-03', // July 4 is a Saturday: observed Friday
      '2026-09-07', '2026-10-12', '2026-11-11', '2026-11-26', '2026-12-25',
    ]);
  });

  it("observes a Saturday New Year's Day on December 31 of the year before", () => {
    // January 1, 2022 was a Saturday.
    expect(federalHolidays(2021).at(-1)).toEqual({ name: "New Year's Day", date: '2022-01-01', observed: '2021-12-31' });
    expect(federalHolidays(2022).some((holiday) => holiday.date === '2022-01-01')).toBe(false);
  });

  it('skips weekends and holidays when adding', () => {
    // Friday + 1 is Monday.
    expect(addBusinessDays('2026-12-04', 1).date).toBe('2026-12-07');
    // Thursday Dec 24 + 1 skips Christmas (Fri) and the weekend.
    const christmas = addBusinessDays('2026-12-24', 1);
    expect(christmas.date).toBe('2026-12-28');
    expect(christmas.holidaysSkipped.map((holiday) => holiday.name)).toEqual(['Christmas Day']);
    // Counting back over Thanksgiving.
    expect(addBusinessDays('2026-11-27', -1).date).toBe('2026-11-25');
    expect(addBusinessDays('2026-11-27', 0).date).toBe('2026-11-27');
  });

  it('counts business days after the start up to and including the end', () => {
    expect(countBusinessDays('2026-12-07', '2026-12-11')).toBe(4);
    expect(countBusinessDays('2026-12-11', '2026-12-07')).toBe(-4);
    expect(countBusinessDays('2026-12-21', '2026-12-31')).toBe(7); // Christmas skipped
    expect(countBusinessDays('2026-12-07', '2026-12-07')).toBe(0);
  });

  it('refuses dates that do not exist and out-of-range input', () => {
    expect(() => addBusinessDays('2026-02-30', 1)).toThrow(/not a date/);
    expect(() => addBusinessDays('2026-02-01', 1.5)).toThrow(/whole number/);
    expect(() => federalHolidays(1900)).toThrow(/between/);
  });
});

describe('business-days MCP server', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let client: Client;
  beforeAll(async () => {
    server = await startServer(buildServer);
    client = await connect(server.url);
  });
  afterAll(async () => {
    await client.close();
    await server.close();
  });

  it('lists three read-only tools with every hint set', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(['add_business_days', 'count_business_days', 'list_holidays']);
    for (const tool of tools)
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
  });

  it('answers a deadline over HTTP', async () => {
    const result = await call<{ date: string }>(client, 'add_business_days', { start: '2026-12-24', days: 3 });
    expect(result.date).toBe('2026-12-30');
    expect(await call(client, 'count_business_days', { start: '2026-12-07', end: '2026-12-11' })).toEqual({ businessDays: 4 });
  });

  it('returns a tool error, not a crash, for a bad date', async () => {
    const result = await client.callTool({ name: 'add_business_days', arguments: { start: '2026-13-01', days: 1 } });
    expect(result.isError).toBe(true);
  });
});
