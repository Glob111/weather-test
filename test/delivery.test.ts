import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runScheduler, type SchedulerDb, type SchedulerDeps } from '../src/lambdas/scheduler/core.ts';
import { processPush, type PushDb, type PushPayload } from '../src/lambdas/push/core.ts';
import type { SchedulerEvent } from '../src/shared/types.ts';

const DATE = '2026-01-15';
const quiet = { log() {}, error() {} };
const users = [
  { id: 1, cellId: 'rain', pushToken: 't1' },
  { id: 2, cellId: 'hail', pushToken: 't2' },
  { id: 3, cellId: 'sunny', pushToken: 't3' },
];
const advice: Record<string, Awaited<ReturnType<SchedulerDeps['getAdvice']>>> = {
  rain: { level: 'warning', notify: true, title: 'Дощ', text: 'Візьміть парасолю' },
  hail: { level: 'urgent', notify: true, title: 'Град', text: 'Сховайтесь' },
  sunny: { level: 'info', notify: false, title: 'Ясно', text: 'Гарного дня' },
};

type Row = {
  id: number;
  userId: number;
  cellId: string;
  date: string;
  type: string;
  title: string;
  body: string;
  dedupeKey: string;
  status: string;
  claimedAt?: Date | null;
  sentAt?: Date;
};

function fakePrisma() {
  const rows: Row[] = [];
  const match = (row: Row, where: object): boolean => Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as object[]).some((option) => match(row, option));
    const value = row[k as keyof Row];
    if (v?.lt) return value != null && value < v.lt;
    return (value ?? null) === v;
  });
  const db: SchedulerDb & PushDb & { rows: Row[] } = {
    rows,
    user: { findMany: async ({ where }) => users.filter((u) => !where || where.cellId.in.includes(u.cellId)) },
    notification: {
      findUnique: async ({ where, include }: { where: object; include?: object }) => {
        const row = rows.find((r) => match(r, where));
        if (!row) return null;
        const user = users.find((u) => u.id === row.userId)!;
        return include ? { ...row, user } : { ...row, user };
      },
      findMany: async ({ where }) => rows.filter((r) => match(r, where)).map((r) => ({ ...r })),
      create: async ({ data }) => {
        if (rows.some((r) => r.dedupeKey === data.dedupeKey)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        const row = { id: rows.length + 1, ...data };
        rows.push(row);
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        const found = rows.filter((r) => match(r, where));
        found.forEach((r) => Object.assign(r, data));
        return { count: found.length };
      },
    },
  };
  return db;
}

function setup() {
  const prisma = fakePrisma();
  const messages: { queue: string | undefined; notificationId: number }[] = [];
  const state = { fail: false };
  const deps: SchedulerDeps = {
    prisma,
    log: quiet,
    getAdvice: async (cellId) => advice[cellId] ?? null,
    sendMessage: async (queue, body) => {
      if (state.fail) throw new Error('SQS down');
      messages.push({ queue, ...body });
    },
    today: () => DATE,
    queues: { push: 'push', urgent: 'urgent' },
  };
  return { prisma, messages, state, deps };
}

const urgentEvent: SchedulerEvent = { type: 'urgent', cellIds: ['hail'], date: DATE };
const sqsEvent = (...bodies: string[]) => ({ Records: bodies.map((body, i) => ({ messageId: `m${i}`, body })) });

test('scheduled: daily for rain, recovers a missing urgent, nothing for sunny', async () => {
  const { prisma, messages, deps } = setup();
  await runScheduler({ type: 'scheduled' }, deps);
  assert.deepEqual(prisma.rows.map((r) => r.dedupeKey), [`1:${DATE}:daily`, `2:${DATE}:urgent`]);
  assert.deepEqual(messages, [{ queue: 'push', notificationId: 1 }, { queue: 'urgent', notificationId: 2 }]);
});

test('urgent: goes to urgent queue, only for requested cells', async () => {
  const { prisma, messages, deps } = setup();
  await runScheduler(urgentEvent, deps);
  assert.deepEqual(prisma.rows.map((r) => r.dedupeKey), [`2:${DATE}:urgent`]);
  assert.deepEqual(messages, [{ queue: 'urgent', notificationId: 1 }]);
});

test('repeated runs create no duplicate rows; sent ones are not re-enqueued', async () => {
  const { prisma, messages, deps } = setup();
  await runScheduler({ type: 'scheduled' }, deps);
  await processPush(sqsEvent('{"notificationId":1}', '{"notificationId":2}'), { prisma, log: quiet });
  await runScheduler({ type: 'scheduled' }, deps);
  assert.equal(prisma.rows.length, 2);
  assert.equal(messages.length, 2);
});

test('failed SQS send is retried by a later run', async () => {
  const { prisma, messages, state, deps } = setup();
  state.fail = true;
  await assert.rejects(runScheduler(urgentEvent, deps), AggregateError);
  await assert.rejects(runScheduler({ type: 'scheduled' }, deps), AggregateError);
  state.fail = false;
  await runScheduler({ type: 'scheduled' }, deps);
  assert.equal(prisma.rows.length, 2);
  assert.deepEqual(messages.map((m) => m.queue).sort(), ['push', 'urgent']);
});

test('create race (P2002) reuses the existing row', async () => {
  const { prisma, messages, deps } = setup();
  const { create } = prisma.notification;
  prisma.notification.create = async (args) => {
    await create(args);
    return create(args);
  };
  await runScheduler(urgentEvent, deps);
  assert.equal(prisma.rows.length, 1);
  assert.equal(messages.length, 1);
});

test('unknown event type is rejected', async () => {
  await assert.rejects(runScheduler({} as SchedulerEvent, setup().deps), /Unknown/);
});

test('push: marks sent once, reports only bad messages', async () => {
  const { prisma, deps } = setup();
  await runScheduler(urgentEvent, deps);
  const sent: PushPayload[] = [];
  const sentAt = new Date('2026-01-15T10:00:00Z');
  const result = await processPush(
    sqsEvent('{"notificationId":1}', 'broken', '{"notificationId":99}', '{"notificationId":1}'),
    { prisma, log: quiet, clock: () => sentAt, send: (m) => sent.push(m) },
  );
  assert.deepEqual(result.batchItemFailures, [{ itemIdentifier: 'm1' }, { itemIdentifier: 'm2' }]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].token, 't2');
  assert.equal(prisma.rows[0].status, 'sent');
  assert.equal(prisma.rows[0].sentAt, sentAt);
});

test('push: send failure keeps notification queued', async () => {
  const { prisma, deps } = setup();
  await runScheduler(urgentEvent, deps);
  const result = await processPush(sqsEvent('{"notificationId":1}'), {
    prisma, log: quiet, send: () => { throw new Error('FCM down'); },
  });
  assert.equal(result.batchItemFailures.length, 1);
  assert.equal(prisma.rows[0].status, 'queued');
});

test('push: concurrent copies of one message send once', async () => {
  const { prisma, deps } = setup();
  await runScheduler(urgentEvent, deps);
  const sent: PushPayload[] = [];
  const run = () => processPush(sqsEvent('{"notificationId":1}'), { prisma, log: quiet, send: (m) => sent.push(m) });
  await Promise.all([run(), run()]);
  assert.equal(sent.length, 1);
});
