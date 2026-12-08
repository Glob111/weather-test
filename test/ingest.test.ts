import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWeather } from '../src/lambdas/fetch/index.ts';
import { BATCH_SIZE, dispatch } from '../src/lambdas/dispatcher/index.ts';
import { LOCATIONS } from '../src/shared/locations.ts';
import type { CellsMessage, ProviderResponse } from '../src/shared/types.ts';

const DATE = '2026-12-08';

// --- fetch ------------------------------------------------------------------

test('fetch: one raw file per location under raw/<date>/', async () => {
  const written = new Map<string, string>();
  const result = await fetchWeather(undefined, {
    put: async (key, body) => written.set(key, body),
    date: DATE,
    timestamp: 1000,
  });
  assert.equal(result.date, DATE);
  assert.deepEqual(
    [...written.keys()].sort(),
    LOCATIONS.map((l) => `raw/${DATE}/${l.cellId}-1000.json`).sort(),
  );
  for (const location of LOCATIONS) {
    const body = JSON.parse(written.get(`raw/${DATE}/${location.cellId}-1000.json`) ?? '') as ProviderResponse;
    assert.equal(body.cellId, location.cellId);
    assert.equal(body.date, DATE);
    assert.equal(body.hourly.length, 24);
  }
});

test('fetch: corrupt mode writes a single unparsable file', async () => {
  const written = new Map<string, string>();
  const result = await fetchWeather({ corrupt: true }, {
    put: async (key, body) => written.set(key, body),
    date: DATE,
    timestamp: 1000,
  });
  assert.deepEqual(result.keys, [`raw/${DATE}/corrupt-1000.json`]);
  assert.equal(written.size, 1);
  assert.throws(() => JSON.parse([...written.values()][0] ?? ''));
});

// --- dispatcher -------------------------------------------------------------

test('dispatcher: splits cells into batches of BATCH_SIZE', async () => {
  const sent: { queue: string; body: CellsMessage }[] = [];
  const cellIds = Array.from({ length: BATCH_SIZE * 2 + 3 }, (_, i) => `cell-${i}`);
  const result = await dispatch({ detail: { cellIds, date: DATE } }, async (queue, body) => sent.push({ queue, body }), 'q');
  assert.equal(result.dispatched, cellIds.length);
  assert.deepEqual(sent.map((m) => m.body.cellIds.length), [BATCH_SIZE, BATCH_SIZE, 3]);
  assert.deepEqual(sent.flatMap((m) => m.body.cellIds), cellIds);
  assert.ok(sent.every((m) => m.queue === 'q' && m.body.date === DATE));
});

test('dispatcher: an empty event sends nothing; cells without a date are rejected', async () => {
  let sends = 0;
  const send = async () => { sends += 1; };
  assert.deepEqual(await dispatch({}, send, 'q'), { dispatched: 0 });
  await assert.rejects(dispatch({ detail: { cellIds: ['a'] } }, send, 'q'), /without a date/);
  assert.equal(sends, 0);
});

test('mock: Kharkiv rain is over by 12:00 and gives info advice without a notification', async () => {
  const { buildProviderResponse } = await import('../src/mocks/weather.ts');
  const { buildAdvice } = await import('../src/lambdas/advice/rules.ts');
  const kharkiv = LOCATIONS.find((l) => l.slug === 'kharkiv');
  assert.ok(kharkiv);
  const forecast = buildProviderResponse(kharkiv, DATE);
  assert.deepEqual(forecast.hourly.filter((h) => h.condition === 'rain').map((h) => h.hour), [8, 9, 10]);
  const advice = buildAdvice(forecast, { cellId: kharkiv.cellId, date: DATE, nowHour: 12, forecastHash: 'h', generatedAt: 'now' });
  assert.equal(advice.level, 'info');
  assert.equal(advice.notify, false);
  assert.equal(advice.title, 'Ясна погода');
});
