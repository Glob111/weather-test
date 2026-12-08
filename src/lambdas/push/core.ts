import type { NotificationStatus, PushMessage, SqsBatchResponse, SqsEvent } from '../../shared/types.ts';

export type PushPayload = { token: string; type: string; title: string; body: string };
type Logger = Pick<Console, 'log' | 'error'>;

/** The part of PrismaClient that push uses. */
export type PushDb = {
  notification: {
    findUnique(args: { where: { id: number }; include: { user: true } }): PromiseLike<
      { type: string; title: string; body: string; status: string; user: { pushToken: string } } | null
    >;
    updateMany(args: {
      where: { id: number; status?: NotificationStatus; OR?: ({ claimedAt: null } | { claimedAt: { lt: Date } })[] };
      data: { status?: NotificationStatus; claimedAt?: Date | null; sentAt?: Date };
    }): PromiseLike<{ count: number }>;
  };
};

type PushDeps = {
  prisma: PushDb;
  send?: (payload: PushPayload, log: Logger) => unknown;
  clock?: () => Date;
  log?: Logger;
};

/** FCM/APNs mock: log only. */
export function mockSend({ token, type, title, body }: PushPayload, log: Pick<Console, 'log'> = console): void {
  log.log(`[push:${type}] -> ${token}: ${title} | ${body}`);
}

// How long a claim holds if the Lambda dies in the middle of sending.
const CLAIM_TTL_MS = 15_000; // shorter than the queue's visibility timeout (20 s)

/**
 * Processes an SQS batch. Send first, then mark `sent` (at-least-once):
 * a repeated push after a failure is better than a lost one.
 */
export async function processPush(
  event: SqsEvent,
  { prisma, send = mockSend, clock = () => new Date(), log = console }: PushDeps,
): Promise<SqsBatchResponse> {
  const batchItemFailures: SqsBatchResponse['batchItemFailures'] = [];

  for (const record of event?.Records ?? []) {
    try {
      const { notificationId } = JSON.parse(record.body) as PushMessage;
      if (!Number.isInteger(notificationId)) throw new Error('notificationId must be an integer');

      const notification = await prisma.notification.findUnique({
        where: { id: notificationId },
        include: { user: true },
      });
      if (!notification) throw new Error(`Notification ${notificationId} not found`);
      if (notification.status === 'sent') continue;

      // Atomic claim: of two parallel copies of a message only one sends.
      const { count } = await prisma.notification.updateMany({
        where: {
          id: notificationId,
          status: 'queued',
          OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(clock().getTime() - CLAIM_TTL_MS) } }],
        },
        data: { claimedAt: clock() },
      });
      if (count === 0) continue;

      const { type, title, body, user } = notification;
      try {
        await send({ token: user.pushToken, type, title, body }, log);
      } catch (err) {
        await prisma.notification.updateMany({ where: { id: notificationId }, data: { claimedAt: null } });
        throw err;
      }
      await prisma.notification.updateMany({
        where: { id: notificationId, status: 'queued' },
        data: { status: 'sent', sentAt: clock() },
      });
    } catch (err) {
      log.error(`push: message ${record.messageId} failed`, err);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
}
