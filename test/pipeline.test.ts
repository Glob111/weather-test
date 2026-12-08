import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdvice } from '../src/lambdas/advice/rules.ts';
import { forecastHash, parseForecast, processBatch } from '../src/lambdas/parse/process.ts';
import type { Condition, HourlyForecast } from '../src/shared/types.ts';

const hourly = (condition: (hour: number) => Condition = () => 'clear') =>
  Array.from({ length: 24 }, (_, hour): HourlyForecast => ({
    hour,
    tempC: hour >= 12 && hour <= 16 ? 25 : 20,
    condition: condition(hour),
    precipMm: 0,
    windMs: 3,
  }));

const meta = { cellId: 'cell', date: '2026-12-08', nowHour: 12, forecastHash: 'h', generatedAt: '2026-12-08T10:00:00.000Z' };

test('rain ahead at 12:00 -> warning', () => {
  const advice = buildAdvice({ hourly: hourly((h) => (h >= 16 && h <= 19 ? 'rain' : 'cloudy')), alerts: [] }, meta);
  assert.equal(advice.level, 'warning');
  assert.equal(advice.notify, true);
  assert.match(advice.text, /з 16:00 до 20:00/);
  assert.equal(advice.forecastHash, 'h');
});

test('hail at 12:00 -> urgent', () => {
  const advice = buildAdvice({
    hourly: hourly((h) => (h >= 13 && h < 15 ? 'hail' : 'cloudy')),
    alerts: [{ type: 'hail', severity: 'severe', fromHour: 13, toHour: 15, message: 'Град' }],
  }, meta);
  assert.equal(advice.level, 'urgent');
  assert.equal(advice.notify, true);
  assert.match(advice.text, /з 13:00 до 15:00/);
});

test('sunny at 12:00 -> info, no notification', () => {
  const advice = buildAdvice({ hourly: hourly(), alerts: [] }, meta);
  assert.equal(advice.level, 'info');
  assert.equal(advice.notify, false);
  assert.match(advice.text, /\+25°C/);
});

test('parse: invalid JSON is reported as failed, test event is ignored', async (t) => {
  t.mock.method(console, 'error', () => {});
  const saved: unknown[] = [];
  const s3Message = (id: string, key: string) => ({
    messageId: id,
    body: JSON.stringify({ Records: [{ s3: { bucket: { name: 'weather-raw' }, object: { key } } }] }),
  });
  const good = JSON.stringify({ cellId: 'cell', date: meta.date, hourly: hourly(), alerts: [] });
  const result = await processBatch({
    Records: [
      s3Message('bad', 'raw/bad.json'),
      s3Message('good', 'raw/good%3D1.json'),
      { messageId: 'test', body: JSON.stringify({ Event: 's3:TestEvent' }) },
    ],
  }, {
    readObject: async (_, key) => (key === 'raw/good=1.json' ? good : '{"broken":'),
    saveForecast: async (forecast) => saved.push(forecast),
    publishReady: async () => {},
  });
  assert.deepEqual(result.batchItemFailures, [{ itemIdentifier: 'bad' }]);
  assert.equal(saved.length, 1);
});

// --- advice: edge cases -----------------------------------------------------

test('advice: rain is already falling -> "зараз і до"', () => {
  const advice = buildAdvice({ hourly: hourly((h) => (h >= 10 && h <= 14 ? 'rain' : 'cloudy')), alerts: [] }, meta);
  assert.equal(advice.level, 'warning');
  assert.match(advice.text, /зараз і до 15:00/);
});

test('advice: rain only in the past -> info, no notification', () => {
  const advice = buildAdvice({ hourly: hourly((h) => (h < 10 ? 'rain' : 'clear')), alerts: [] }, meta);
  assert.equal(advice.level, 'info');
  assert.equal(advice.notify, false);
});

test('advice: an alert that has already ended is ignored', () => {
  const advice = buildAdvice({
    hourly: hourly(),
    alerts: [{ type: 'hail', severity: 'severe', fromHour: 8, toHour: 12, message: 'Град' }],
  }, meta);
  assert.equal(advice.level, 'info');
});

test('advice: severe non-hail alert -> urgent with its message', () => {
  const advice = buildAdvice({
    hourly: hourly(),
    alerts: [{ type: 'storm', severity: 'severe', fromHour: 14, toHour: 17, message: 'Сильний вітер.' }],
  }, meta);
  assert.equal(advice.level, 'urgent');
  assert.match(advice.text, /з 14:00 до 17:00\. Сильний вітер\./);
});

test('advice: hail in hourly data without an alert -> urgent', () => {
  const advice = buildAdvice({ hourly: hourly((h) => (h === 18 ? 'hail' : 'cloudy')) }, meta);
  assert.equal(advice.level, 'urgent');
  assert.match(advice.text, /з 18:00 до 19:00/);
});

// --- parse ------------------------------------------------------------------

const s3Body = (...keys: string[]) =>
  JSON.stringify({ Records: keys.map((key) => ({ s3: { bucket: { name: 'weather-raw' }, object: { key } } })) });
const forecastJson = (cellId: string, extra: object = {}) =>
  JSON.stringify({ cellId, date: meta.date, issuedAt: new Date().toISOString(), hourly: hourly(), alerts: [], ...extra });

test('parse: happy path saves the forecast and publishes ForecastReady', async () => {
  const saved: { cellId: string; hash: string }[] = [];
  const published: unknown[] = [];
  const result = await processBatch({ Records: [{ messageId: 'm1', body: s3Body('raw/a.json', 'raw/b.json') }] }, {
    readObject: async (bucket, key) => {
      assert.equal(bucket, 'weather-raw');
      return forecastJson(key === 'raw/a.json' ? 'cell-a' : 'cell-b');
    },
    saveForecast: async (forecast) => saved.push(forecast),
    publishReady: async (detail) => published.push(detail),
  });
  assert.deepEqual(result.batchItemFailures, []);
  assert.deepEqual(saved.map((f) => f.cellId), ['cell-a', 'cell-b']);
  assert.deepEqual(published, [{ cellIds: ['cell-a'], date: meta.date }, { cellIds: ['cell-b'], date: meta.date }]);
});

test('parse: hash ignores issuedAt but changes with the weather', () => {
  const a = parseForecast(forecastJson('c', { issuedAt: '2026-01-01T00:00:00Z' }));
  const b = parseForecast(forecastJson('c', { issuedAt: '2026-06-01T00:00:00Z' }));
  const c = parseForecast(forecastJson('c', { alerts: [{ type: 'hail', severity: 'severe', fromHour: 1, toHour: 2 }] }));
  assert.equal(forecastHash(a), forecastHash(b));
  assert.notEqual(forecastHash(a), forecastHash(c));
});

test('parse: incomplete forecast or non-S3 message fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.throws(() => parseForecast(forecastJson('c', { hourly: hourly().slice(0, 23) })), /Invalid forecast/);
  assert.throws(() => parseForecast(JSON.stringify({ date: meta.date, hourly: hourly(), alerts: [] })), /Invalid forecast/);

  let published = 0;
  const result = await processBatch({
    Records: [
      { messageId: 'partial', body: s3Body('raw/p.json') },
      { messageId: 'not-s3', body: JSON.stringify({ hello: 'world' }) },
      { messageId: 'not-json', body: 'oops' },
    ],
  }, {
    readObject: async () => forecastJson('c', { alerts: undefined }),
    saveForecast: async () => {},
    publishReady: async () => { published += 1; },
  });
  assert.deepEqual(result.batchItemFailures.map((f) => f.itemIdentifier), ['partial', 'not-s3', 'not-json']);
  assert.equal(published, 0);
});

test('parse: a failed publish fails the message so it is retried', async (t) => {
  t.mock.method(console, 'error', () => {});
  const result = await processBatch({ Records: [{ messageId: 'm1', body: s3Body('raw/a.json') }] }, {
    readObject: async () => forecastJson('cell-a'),
    saveForecast: async () => {},
    publishReady: async () => { throw new Error('EventBridge down'); },
  });
  assert.deepEqual(result.batchItemFailures, [{ itemIdentifier: 'm1' }]);
});
