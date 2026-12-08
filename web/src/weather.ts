import type { Condition } from './types.ts';

export const CONDITIONS: Record<Condition, { label: string; icon: string }> = {
  clear: { label: 'Ясно', icon: '☀️' },
  cloudy: { label: 'Хмарно', icon: '☁️' },
  rain: { label: 'Дощ', icon: '🌧️' },
  hail: { label: 'Град', icon: '🧊' },
};

export const condition = (code: Condition) => CONDITIONS[code] || { label: code || '—', icon: '❔' };
export const temp = (t: number) => `${t > 0 ? '+' : ''}${Math.round(t)}°`;
export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;
