import { createHash } from 'node:crypto';
import type { CellsMessage, ForecastData, ProviderResponse, S3Notification, SqsBatchResponse, SqsEvent } from '../../shared/types.ts';

/** Parses the provider response; throws on broken or incomplete JSON. */
export function parseForecast(raw: string): ProviderResponse {
  const data = JSON.parse(raw) as Partial<ProviderResponse> | null;
  if (!data?.cellId || !data.date || !Array.isArray(data.hourly) || data.hourly.length !== 24 || !Array.isArray(data.alerts)) {
    throw new Error('Invalid forecast payload');
  }
  return data as ProviderResponse;
}

/** Hash of the meaningful part only: issuedAt does not affect it. */
export const forecastHash = ({ hourly, alerts }: ForecastData): string =>
  createHash('sha256').update(JSON.stringify({ hourly, alerts })).digest('hex');

export type ParseDeps = {
  readObject(bucket: string, key: string): Promise<string>;
  saveForecast(forecast: { cellId: string; date: string; data: ProviderResponse; hash: string }): Promise<unknown>;
  publishReady(detail: CellsMessage): Promise<unknown>;
};

/**
 * Processes an SQS batch. Failed messages return to the queue and eventually reach the DLQ.
 */
export async function processBatch(
  event: SqsEvent,
  { readObject, saveForecast, publishReady }: ParseDeps,
): Promise<SqsBatchResponse> {
  const batchItemFailures: SqsBatchResponse['batchItemFailures'] = [];
  for (const message of event.Records ?? []) {
    try {
      const body = JSON.parse(message.body) as S3Notification;
      if (body.Event === 's3:TestEvent') continue;
      if (!Array.isArray(body.Records)) throw new Error('Not an S3 event notification');
      for (const { s3 } of body.Records) {
        const key = decodeURIComponent(s3.object.key.replace(/\+/g, ' '));
        const data = parseForecast(await readObject(s3.bucket.name, key));
        const { cellId, date } = data;
        await saveForecast({ cellId, date, data, hash: forecastHash(data) });
        await publishReady({ cellIds: [cellId], date });
      }
    } catch (error) {
      console.error(`parse failed for message ${message.messageId}:`, error);
      batchItemFailures.push({ itemIdentifier: message.messageId });
    }
  }
  return { batchItemFailures };
}
