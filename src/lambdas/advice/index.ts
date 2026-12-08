/**
 * Lambda: advice
 * Trigger: SQS `cells-queue`; failures go to `cells-dlq`.
 * Does:    builds rule-based advice for each cell from its forecast (see rules.ts) and stores it in Redis.
 * Output:  for urgent advice, invokes `scheduler` asynchronously with `{ type: "urgent", cellIds, date }`.
 */
import '../../shared/secrets.ts'; // must stay the first import (AWS secrets -> env)
import { invokeAsync } from '../../shared/aws.ts';
import { setAdvice } from '../../shared/cache.ts';
import { config } from '../../shared/config.ts';
import { prisma } from '../../shared/db.ts';
import { now } from '../../shared/time.ts';
import { buildAdvice } from './rules.ts';
import type { CellsMessage, ForecastData, SqsBatchResponse, SqsEvent } from '../../shared/types.ts';

async function processCells({ cellIds, date }: CellsMessage): Promise<void> {
  const urgent: string[] = [];
  for (const cellId of cellIds) {
    const forecast = await prisma.forecast.findUnique({ where: { cellId_date: { cellId, date } } });
    if (!forecast) throw new Error(`No forecast for ${cellId} on ${date}`);
    const advice = buildAdvice(forecast.data as unknown as ForecastData, {
      cellId,
      date,
      nowHour: now().hour,
      forecastHash: forecast.hash,
      generatedAt: new Date().toISOString(),
    });
    await setAdvice(advice);
    if (advice.level === 'urgent') urgent.push(cellId);
  }
  if (urgent.length) await invokeAsync(config.schedulerFunction, { type: 'urgent', cellIds: urgent, date });
}

export async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
  const batchItemFailures: SqsBatchResponse['batchItemFailures'] = [];
  for (const message of event.Records ?? []) {
    try {
      await processCells(JSON.parse(message.body) as CellsMessage);
    } catch (error) {
      console.error(`advice failed for message ${message.messageId}:`, error);
      batchItemFailures.push({ itemIdentifier: message.messageId });
    }
  }
  return { batchItemFailures };
}
