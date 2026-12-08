import type { ApiError } from './types.ts';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:4566/restapis/weather/local/_user_request_';

interface RequestOptions {
  body?: object;
  method?: 'GET' | 'POST';
  signal?: AbortSignal;
  timeout?: number;
}

export async function request<T>(
  path: string,
  { body, method = 'GET', signal, timeout = 15000 }: RequestOptions = {},
): Promise<T> {
  const timer = AbortSignal.timeout(timeout);
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      signal: signal ? AbortSignal.any([signal, timer]) : timer,
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error(timer.aborted ? 'Сервер не відповів вчасно' : 'Немає з’єднання з сервером');
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as ApiError | null)?.error || `Помилка сервера (${res.status})`);
  return data as T;
}
