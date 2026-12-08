import { Redis } from 'ioredis';
import { config } from './config.ts';
import type { Advice } from './types.ts';

let client: Redis | undefined;
export function redis(): Redis {
  client ??= new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
  return client;
}

export const adviceKey = (cellId: string, date: string) => `advice:${cellId}:${date}`;

export async function getAdvice(cellId: string, date: string): Promise<Advice | null> {
  const raw = await redis().get(adviceKey(cellId, date));
  return raw ? (JSON.parse(raw) as Advice) : null;
}

export async function setAdvice(advice: Advice): Promise<void> {
  await redis().set(adviceKey(advice.cellId, advice.date), JSON.stringify(advice), 'EX', 60 * 60 * 48);
}
