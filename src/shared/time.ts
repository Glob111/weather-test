import { config } from './config.ts';

/** Today's date (YYYY-MM-DD) in the application time zone. */
export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone }).format(new Date());
}

/** Mocked "now" for all users. */
export function now() {
  const time = config.mockNow;
  return { date: today(), time, hour: Number(time.split(':')[0]) };
}
