/**
 * Lambda: parse
 * Trigger: SQS `parse-queue` (S3 ObjectCreated notifications); failures go to `parse-dlq`.
 * Does:    reads the raw file, validates it, upserts `Forecast` (one row per cell and date).
 * Output:  EventBridge `ForecastReady` event with `{ cellIds, date }` on `weather-bus`.
 */
import '../../shared/secrets.ts'; // must stay the first import (AWS secrets -> env)
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { s3, eventBridge } from '../../shared/aws.ts';
import { config } from '../../shared/config.ts';
import { prisma } from '../../shared/db.ts';
import { processBatch, type ParseDeps } from './process.ts';
import type { SqsBatchResponse, SqsEvent } from '../../shared/types.ts';

const deps: ParseDeps = {
  async readObject(Bucket, Key) {
    const object = await s3.send(new GetObjectCommand({ Bucket, Key }));
    if (!object.Body) throw new Error(`Empty object: ${Key}`);
    return object.Body.transformToString();
  },
  saveForecast({ cellId, date, data, hash }) {
    return prisma.forecast.upsert({
      where: { cellId_date: { cellId, date } },
      create: { cellId, date, data, hash },
      update: { data, hash },
    });
  },
  async publishReady(detail) {
    const result = await eventBridge.send(new PutEventsCommand({
      Entries: [{
        EventBusName: config.eventBus,
        Source: 'weather.parse',
        DetailType: 'ForecastReady',
        Detail: JSON.stringify(detail),
      }],
    }));
    if (result.FailedEntryCount) throw new Error(`PutEvents failed: ${result.Entries?.[0]?.ErrorMessage}`);
  },
};

export async function handler(event: SqsEvent): Promise<SqsBatchResponse> {
  return processBatch(event, deps);
}
