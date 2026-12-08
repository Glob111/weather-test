/**
 * Lambda: scheduler
 * Trigger: EventBridge schedule every 5 min (`{ type: "scheduled" }`) or `advice` (`{ type: "urgent", ... }`).
 * Does:    reads advice from Redis and users from the DB, creates `Notification` rows (see core.ts).
 * Output:  `{ notificationId }` messages to `push-queue` (daily) or `urgent-queue` (urgent).
 */
import '../../shared/secrets.ts'; // must stay the first import (AWS secrets -> env)
import { sendMessage } from '../../shared/aws.ts';
import { getAdvice } from '../../shared/cache.ts';
import { config } from '../../shared/config.ts';
import { prisma } from '../../shared/db.ts';
import { now } from '../../shared/time.ts';
import { runScheduler } from './core.ts';
import type { SchedulerEvent } from '../../shared/types.ts';

export async function handler(event: SchedulerEvent) {
  const result = await runScheduler(event, {
    prisma,
    getAdvice,
    sendMessage,
    today: () => now().date,
    queues: { push: config.pushQueueUrl, urgent: config.urgentQueueUrl },
  });
  console.log('scheduler done', JSON.stringify(result));
  return result;
}
