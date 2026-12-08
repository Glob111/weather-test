import type { Advice, NotificationStatus, NotificationType, PushMessage, SchedulerEvent } from '../../shared/types.ts';

type NotificationRow = { id: number; type: string; status: string };

type NewNotification = {
  userId: number;
  cellId: string;
  date: string;
  type: NotificationType;
  title: string;
  body: string;
  dedupeKey: string;
  status: NotificationStatus;
};

/** The part of PrismaClient that the scheduler uses. */
export type SchedulerDb = {
  user: {
    findMany(args: { where?: { cellId: { in: string[] } } }): PromiseLike<{ id: number; cellId: string }[]>;
  };
  notification: {
    findUnique(args: { where: { dedupeKey: string } }): PromiseLike<NotificationRow | null>;
    findMany(args: { where: { date: string; status: NotificationStatus } }): PromiseLike<NotificationRow[]>;
    create(args: { data: NewNotification }): PromiseLike<NotificationRow>;
  };
};

export type SchedulerDeps = {
  prisma: SchedulerDb;
  getAdvice: (cellId: string, date: string) => Promise<Pick<Advice, 'level' | 'notify' | 'title' | 'text'> | null>;
  sendMessage: (queueUrl: string | undefined, message: PushMessage) => Promise<unknown>;
  today: () => string;
  queues: { push: string | undefined; urgent: string | undefined };
  log?: Pick<Console, 'error'>;
};

/**
 * Creates Notification rows and enqueues them.
 *
 * Delivery guarantee: a row stays `queued` until push handles it, so any repeated run
 * (Lambda retry or scheduled) sends it to SQS again. Duplicates in the queue are safe because
 * push atomically claims the row before sending; duplicate rows are blocked by the unique dedupeKey.
 */
export async function runScheduler(
  event: SchedulerEvent,
  deps: SchedulerDeps,
): Promise<{ type: SchedulerEvent['type']; date: string; enqueued: number }> {
  const { prisma, getAdvice, sendMessage, today, queues, log = console } = deps;
  const type = event?.type;
  if (type !== 'scheduled' && type !== 'urgent') throw new Error(`Unknown scheduler event type: ${type}`);

  const urgentEvent = event.type === 'urgent' ? event : null;
  const urgent = urgentEvent !== null;
  const date = urgentEvent?.date || today();
  const errors: unknown[] = [];
  const handled = new Set<number>();
  let enqueued = 0;

  const attempt = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      log.error(`scheduler: ${label} failed`, err);
      errors.push(err);
    }
  };

  const enqueue = async (notification: NotificationRow) => {
    if (notification.status !== 'queued' || handled.has(notification.id)) return;
    handled.add(notification.id);
    const queueUrl = notification.type === 'urgent' ? queues.urgent : queues.push;
    await sendMessage(queueUrl, { notificationId: notification.id });
    enqueued += 1;
  };

  const users = await prisma.user.findMany(
    urgentEvent ? { where: { cellId: { in: urgentEvent.cellIds ?? [] } } } : {},
  );
  const adviceByCell = new Map<string, Awaited<ReturnType<SchedulerDeps['getAdvice']>>>();

  for (const user of users) {
    await attempt(`user ${user.id}`, async () => {
      if (!adviceByCell.has(user.cellId)) adviceByCell.set(user.cellId, await getAdvice(user.cellId, date));
      const advice = adviceByCell.get(user.cellId);
      const isUrgent = advice?.level === 'urgent';
      // A scheduled run also creates missed urgent ones; an urgent event does not touch daily ones.
      if (!advice?.notify || (urgent && !isUrgent)) return;
      const kind = isUrgent ? 'urgent' : 'daily';

      await enqueue(await findOrCreate(prisma, {
        userId: user.id,
        cellId: user.cellId,
        date,
        type: kind,
        title: advice.title,
        body: advice.text,
        dedupeKey: `${user.id}:${date}:${kind}`,
        status: 'queued',
      }));
    });
  }

  // A scheduled run picks up everything stuck (including urgent ones whose send failed).
  if (!urgent) {
    const stuck = await prisma.notification.findMany({ where: { date, status: 'queued' } });
    for (const notification of stuck) {
      await attempt(`notification ${notification.id}`, () => enqueue(notification));
    }
  }

  if (errors.length) throw new AggregateError(errors, `scheduler: ${errors.length} operation(s) failed`);
  return { type, date, enqueued };
}

async function findOrCreate(prisma: SchedulerDb, data: NewNotification): Promise<NotificationRow> {
  const where = { dedupeKey: data.dedupeKey };
  const existing = await prisma.notification.findUnique({ where });
  if (existing) return existing;
  try {
    return await prisma.notification.create({ data });
  } catch (err) {
    if ((err as { code?: string }).code !== 'P2002') throw err; // a parallel run got there first
    const winner = await prisma.notification.findUnique({ where });
    if (!winner) throw err;
    return winner;
  }
}
