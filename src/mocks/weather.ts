import type { HourlyForecast, Location, ProviderResponse, Scenario } from '../shared/types.ts';

// Mock weather provider response. Deterministic for the same (location, date).

// Anchor points [hour, °C]; linear interpolation between them.
type Point = [hour: number, tempC: number];

const TEMPS: Record<Scenario, Point[]> = {
  rain: [[0, 14], [5, 12], [13, 22], [16, 19], [20, 16], [23, 14]],
  hail: [[0, 15], [5, 13], [12, 24], [13, 17], [15, 18], [18, 21], [23, 15]],
  morningRain: [[0, 13], [6, 11], [9, 12], [11, 15], [15, 22], [19, 19], [23, 14]],
  sunny: [[0, 18], [5, 17], [8, 20], [12, 25], [16, 25], [20, 20], [23, 18]],
};

function tempAt(points: Point[], hour: number): number {
  const i = points.findIndex(([h]) => h >= hour);
  const [h1, t1] = points[i];
  if (h1 === hour) return t1;
  const [h0, t0] = points[i - 1];
  return Math.round(t0 + ((t1 - t0) * (hour - h0)) / (h1 - h0));
}

function hourlyEntry(scenario: Scenario, hour: number): HourlyForecast {
  const entry: HourlyForecast = { hour, tempC: tempAt(TEMPS[scenario], hour), condition: 'clear', precipMm: 0, windMs: 3 };
  if (scenario === 'sunny') return entry;
  if (scenario === 'rain' && hour >= 16 && hour < 20) {
    return { ...entry, condition: 'rain', precipMm: 2.5, windMs: 6 };
  }
  // Rain that has already ended by the mocked 12:00, then clear skies.
  if (scenario === 'morningRain') {
    return hour >= 8 && hour < 11 ? { ...entry, condition: 'rain', precipMm: 3, windMs: 7 } : entry;
  }
  if (scenario === 'hail' && hour >= 13 && hour < 15) {
    return { ...entry, condition: 'hail', precipMm: 8, windMs: 14 };
  }
  return { ...entry, condition: 'cloudy' };
}

export function buildProviderResponse(location: Location, date: string): ProviderResponse {
  const { cellId, city, scenario } = location;
  if (!TEMPS[scenario]) throw new Error(`Unknown weather scenario: ${scenario}`);
  return {
    provider: 'mock-weather',
    cellId,
    city,
    date,
    timezone: 'Europe/Kyiv',
    issuedAt: new Date().toISOString(),
    hourly: Array.from({ length: 24 }, (_, hour) => hourlyEntry(scenario, hour)),
    alerts: scenario === 'hail'
      ? [{ type: 'hail', severity: 'severe', fromHour: 13, toHour: 15, message: 'Сильний град з 13:00 до 15:00. Залишайтеся в приміщенні.' }]
      : [],
  };
}
