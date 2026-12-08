/**
 * Lambda: push
 * Trigger: SQS `push-queue` and `urgent-queue`; failures go to their DLQs.
 * Does:    claims the notification, "sends" it through the FCM/APNs mock, marks it `sent` (see core.ts).
 */
import '../../shared/secrets.ts'; // must stay the first import (AWS secrets -> env)
import { prisma } from '../../shared/db.ts';
import { processPush } from './core.ts';
import type { SqsBatchResponse, SqsEvent } from '../../shared/types.ts';

export async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
  return processPush(event, { prisma });
}
