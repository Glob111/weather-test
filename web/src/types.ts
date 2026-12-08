// HTTP API types, see ../CONTRACTS.md ("HTTP API" section and the shapes it refers to).

export type Condition = 'clear' | 'cloudy' | 'rain' | 'hail';
export type AdviceLevel = 'info' | 'warning' | 'urgent';

export interface HourlyForecast {
  hour: number;
  tempC: number;
  condition: Condition;
  precipMm: number;
  windMs: number;
}

export interface WeatherAlert {
  type: string;
  severity: string;
  fromHour: number;
  /** Exclusive. */
  toHour: number;
  message: string;
}

export interface Forecast {
  hourly: HourlyForecast[];
  alerts: WeatherAlert[];
}

export interface Advice {
  cellId: string;
  date: string;
  level: AdviceLevel;
  notify: boolean;
  title: string;
  text: string;
  forecastHash: string;
  generatedAt: string;
}

export interface User {
  id: number;
  name: string;
}

export interface Location {
  slug: string;
  city: string;
  cellId: string;
  boundary: [lat: number, lng: number][];
  user: User;
  forecast: Forecast | null;
  advice: Advice | null;
}

/** GET /api/locations */
export interface LocationsResponse {
  now: string;
  date: string;
  locations: Location[];
}

export interface Notification {
  id: number;
  type: 'daily' | 'urgent';
  title: string;
  body: string;
  status: 'queued' | 'sent';
  date: string;
  createdAt: string;
  sentAt: string | null;
}

/** GET /api/users/:userId/notifications */
export interface NotificationsResponse {
  notifications: Notification[];
}

/** POST /api/chat */
export interface ChatRequest {
  userId: number;
  message: string;
}

export interface ChatResponse {
  answer: string;
  source: 'claude' | 'mock';
  context: {
    city: string;
    now: string;
    advice: Advice | null;
  };
}

/** Body of 400/404/500 responses. */
export interface ApiError {
  error: string;
}
