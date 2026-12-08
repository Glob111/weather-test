import type { Advice, Condition, ForecastData, HourlyForecast } from '../../shared/types.ts';

type Span = { fromHour: number; toHour: number };
type Decision = Pick<Advice, 'level' | 'notify' | 'title' | 'text'>;
type AdviceMeta = Pick<Advice, 'cellId' | 'date' | 'forecastHash' | 'generatedAt'> & { nowHour: number };
/** Stored forecasts are not required to carry alerts. */
type ForecastInput = Pick<ForecastData, 'hourly'> & Partial<Pick<ForecastData, 'alerts'>>;

const time = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** The nearest continuous period with the given condition, starting from the current hour. */
function nextSpan(hourly: HourlyForecast[], condition: Condition, nowHour: number): Span | null {
  const hours = new Set(hourly.filter((h) => h.condition === condition && h.hour >= nowHour).map((h) => h.hour));
  if (!hours.size) return null;
  const fromHour = Math.min(...hours);
  let toHour = fromHour + 1;
  while (hours.has(toHour)) toHour += 1;
  return { fromHour, toHour };
}

const when = ({ fromHour, toHour }: Span, nowHour: number) =>
  fromHour <= nowHour ? `зараз і до ${time(toHour)}` : `з ${time(fromHour)} до ${time(toHour)}`;

function decide({ hourly, alerts = [] }: ForecastInput, nowHour: number): Decision {
  // toHour is exclusive: an alert that has already ended is ignored.
  const alert = alerts
    .filter((a) => (a.type === 'hail' || a.severity === 'severe') && a.toHour > nowHour)
    .sort((a, b) => a.fromHour - b.fromHour)[0];
  // Without an alert, hail in the hourly data counts as well.
  let hail: Span | null | undefined;
  if (!alert) hail = nextSpan(hourly, 'hail', nowHour);
  else if (alert.type === 'hail') hail = alert;

  if (hail) {
    return {
      level: 'urgent',
      notify: true,
      title: 'Увага: град!',
      text: `Очікується град ${when(hail, nowHour)}. Залишайтеся в приміщенні та приберіть авто під накриття.`,
    };
  }
  if (alert) {
    return {
      level: 'urgent',
      notify: true,
      title: 'Увага: небезпечна погода!',
      text: `Небезпечні погодні умови ${when(alert, nowHour)}. ${alert.message ?? 'Будьте обережні.'}`,
    };
  }

  const rain = nextSpan(hourly, 'rain', nowHour);
  if (rain) {
    return {
      level: 'warning',
      notify: true,
      title: 'Візьміть парасольку',
      text: `Очікується дощ ${when(rain, nowHour)}. Не забудьте парасольку.`,
    };
  }

  const ahead = hourly.filter((h) => h.hour >= nowHour);
  const maxTemp = Math.max(...ahead.map((h) => h.tempC));
  const clear = ahead.every((h) => h.condition === 'clear');
  return {
    level: 'info',
    notify: false,
    title: clear ? 'Ясна погода' : 'Без опадів',
    text: `До кінця дня ${clear ? 'ясно' : 'без опадів'}, до ${maxTemp > 0 ? '+' : ''}${maxTemp}°C.`,
  };
}

/** Pure function: forecast + "now" -> advice as defined in the contract. */
export function buildAdvice(
  forecast: ForecastInput,
  { cellId, date, nowHour, forecastHash, generatedAt }: AdviceMeta,
): Advice {
  return { cellId, date, ...decide(forecast, nowHour), forecastHash, generatedAt };
}
