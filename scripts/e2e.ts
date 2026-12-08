// End-to-end check of the whole chain against a running stack: fetch -> ... -> push, API, DLQ.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { ChatResponse, LocationsResponse, NotificationsResponse, NotificationType } from '../src/shared/types.ts';

const API = 'http://localhost:4566/restapis/weather/local/_user_request_';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const call = async <T = unknown>(path: string, init?: RequestInit) => {
  const res = await fetch(API + path, init);
  return { status: res.status, body: (await res.json().catch(() => null)) as T | null };
};
const aws = (...args: string[]) =>
  execFileSync('docker', ['compose', 'exec', '-T', 'localstack', 'awslocal', ...args], { encoding: 'utf8' });

async function until<T>(label: string, fn: () => Promise<T>, tries = 45): Promise<NonNullable<T>> {
  for (let i = 0; i < tries; i++) {
    const value = await fn();
    if (value) return value as NonNullable<T>;
    await sleep(2000);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

const ok = (text: string) => console.log(`✓ ${text}`);

assert.equal((await call('/api/dev/run-pipeline', { method: 'POST' })).status, 202);

const { locations, now } = await until('advice in cache', async () => {
  const { body } = await call<LocationsResponse>('/api/locations');
  return body?.locations?.every((l) => l.advice && l.forecast) ? body : null;
});
assert.equal(now, '12:00');
const levels = Object.fromEntries(locations.map((l) => [l.slug, l.advice?.level]));
assert.deepEqual(levels, { kyiv: 'warning', lviv: 'urgent', odesa: 'info', kharkiv: 'info' });
ok('advice: Kyiv warning, Lviv urgent, Odesa and Kharkiv info');

const expected: Record<string, NotificationType[]> = { kyiv: ['daily'], lviv: ['urgent'], odesa: [], kharkiv: [] };
// Regular notifications are created on a schedule (every 5 min); trigger it manually for the test.
aws('lambda', 'invoke', '--function-name', 'scheduler',
  '--payload', '{"type":"scheduled"}', '/tmp/out.json');

for (const loc of locations) {
  const list = await until(`notifications ${loc.slug}`, async () => {
    const { body } = await call<NotificationsResponse>(`/api/users/${loc.user.id}/notifications`);
    assert.ok(body);
    const items = body.notifications;
    return items.length >= expected[loc.slug].length && items.every((n) => n.status === 'sent') ? { items } : null;
  });
  assert.deepEqual(list.items.map((n) => n.type), expected[loc.slug], loc.slug);
  ok(`${loc.slug}: notifications [${expected[loc.slug]}]`);
}

for (const loc of locations) {
  const { status, body } = await call<ChatResponse>('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId: loc.user.id, message: 'Чи брати парасольку?' }),
  });
  assert.equal(status, 200);
  assert.ok(body);
  assert.equal(body.context.city, loc.city);
  ok(`chat ${loc.slug} (${body.source}): ${body.answer.replace(/\s+/g, ' ').slice(0, 140)}`);
}

assert.equal((await call('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 400);
assert.equal((await call('/api/users/999/notifications')).status, 404);
ok('API errors: 400 and 404');

const dlqUrl = JSON.parse(aws('sqs', 'get-queue-url', '--queue-name', 'parse-dlq')).QueueUrl;
const dlqCount = () => Number(JSON.parse(aws('sqs', 'get-queue-attributes', '--queue-url', dlqUrl,
  '--attribute-names', 'ApproximateNumberOfMessages')).Attributes.ApproximateNumberOfMessages);
const before = dlqCount();
aws('lambda', 'invoke', '--function-name', 'fetch',
  '--payload', '{"corrupt":true}', '/tmp/out.json');
await until('broken file in parse-dlq', async () => dlqCount() > before, 90);
ok('broken JSON landed in parse-dlq');
console.log('All checks passed.');
