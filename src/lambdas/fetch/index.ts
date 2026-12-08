/**
 * Lambda: fetch
 * Trigger: EventBridge schedule (every 30 min), the deployer, or POST /api/dev/run-pipeline.
 * Input:   optional `{ "corrupt": true }` to write one broken file (DLQ test).
 * Output:  one raw provider response per location in S3 `raw/<date>/<cellId>-<timestamp>.json`.
 *          S3 then notifies `parse-queue`.
 */
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { s3 } from '../../shared/aws.ts';
import { config } from '../../shared/config.ts';
import { LOCATIONS } from '../../shared/locations.ts';
import { today } from '../../shared/time.ts';
import { buildProviderResponse } from '../../mocks/weather.ts';
import type { FetchEvent } from '../../shared/types.ts';

const putToS3 = (key: string, body: string) =>
  s3.send(new PutObjectCommand({ Bucket: config.rawBucket, Key: key, Body: body, ContentType: 'application/json' }));

export type FetchDeps = {
  put(key: string, body: string): Promise<unknown>;
  date: string;
  timestamp: number;
};

/** Writes one raw provider response per location (or a single broken file for the DLQ test). */
export async function fetchWeather(event: FetchEvent | undefined, { put, date, timestamp }: FetchDeps) {

  // DLQ test: a single broken object only.
  if (event?.corrupt) {
    const key = `raw/${date}/corrupt-${timestamp}.json`;
    await put(key, '{"provider":"mock-weather",');
    return { date, keys: [key] };
  }

  const keys = await Promise.all(LOCATIONS.map(async (location) => {
    const key = `raw/${date}/${location.cellId}-${timestamp}.json`;
    await put(key, JSON.stringify(buildProviderResponse(location, date)));
    return key;
  }));
  return { date, keys };
}

export async function handler(event?: FetchEvent): Promise<{ date: string; keys: string[] }> {
  return fetchWeather(event, { put: putToS3, date: today(), timestamp: Date.now() });
}
