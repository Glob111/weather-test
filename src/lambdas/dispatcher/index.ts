/**
 * Lambda: dispatcher
 * Trigger: EventBridge rule for `ForecastReady` on `weather-bus`.
 * Output:  `{ cellIds, date }` messages to `cells-queue`, split into batches of BATCH_SIZE cells.
 */
import { sendMessage } from '../../shared/aws.ts';
import { config } from '../../shared/config.ts';
import type { CellsMessage } from '../../shared/types.ts';

export const BATCH_SIZE = 10;

type Send = (queueUrl: string, body: CellsMessage) => Promise<unknown>;

/** Splits the event's cells into batches and sends each batch to the queue. */
export async function dispatch(
  event: { detail?: Partial<CellsMessage> },
  send: Send,
  queueUrl: string,
): Promise<{ dispatched: number }> {
  const { cellIds = [], date } = event.detail ?? {};
  if (cellIds.length && !date) throw new Error('ForecastReady event without a date');
  for (let i = 0; i < cellIds.length; i += BATCH_SIZE) {
    await send(queueUrl, { cellIds: cellIds.slice(i, i + BATCH_SIZE), date: date as string });
  }
  return { dispatched: cellIds.length };
}

export async function handler(event: { detail?: CellsMessage }): Promise<{ dispatched: number }> {
  if (!config.cellsQueueUrl) throw new Error('CELLS_QUEUE_URL is not set');
  return dispatch(event, sendMessage, config.cellsQueueUrl);
}
