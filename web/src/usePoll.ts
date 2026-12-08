import { useCallback, useEffect, useState } from 'react';
import { request } from './api.ts';

/** Polls a GET endpoint; the next request starts only after the previous one finishes. */
export function usePoll<T>(path: string, interval: number) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const data = await request<T>(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setState({ data, error: null });
      } catch (e) {
        if (controller.signal.aborted) return;
        setState((s) => ({ data: s.data, error: (e as Error).message }));
      }
      timer = setTimeout(load, interval);
    };
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [path, interval, tick]);

  return { ...state, retry: useCallback(() => setTick((t) => t + 1), []) };
}
