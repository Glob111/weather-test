// Domain types shared across module boundaries; see CONTRACTS.md.
// Type aliases rather than interfaces, so that they are assignable to Prisma JSON values.

// Locations

export type Scenario = 'rain' | 'hail' | 'sunny' | 'morningRain';

export type UserSummary = { id: number; name: string };

/** [lat, lng] */
export type LatLng = [number, number];

export type Location = {
  slug: string;
  city: string;
  lat: number;
  lng: number;
  scenario: Scenario;
  cellId: string;
  boundary: LatLng[];
  user: UserSummary;
};

// Weather provider response

export type Condition = 'clear' | 'cloudy' | 'rain' | 'hail';

export type HourlyForecast = {
  hour: number;
  tempC: number;
  condition: Condition;
  precipMm: number;
  windMs: number;
};

export type WeatherAlert = {
  type: string;
  severity: string;
  fromHour: number;
  /** exclusive */
  toHour: number;
  message?: string;
};

export type ForecastData = { hourly: HourlyForecast[]; alerts: WeatherAlert[] };

export type ProviderResponse = ForecastData & {
  provider: string;
  cellId: string;
  city: string;
  date: string;
  timezone: string;
  issuedAt: string;
};

// Advice

export type AdviceLevel = 'info' | 'warning' | 'urgent';

export type Advice = {
  cellId: string;
  date: string;
  level: AdviceLevel;
  notify: boolean;
  title: string;
  text: string;
  forecastHash: string;
  generatedAt: string;
};

// Events and queue messages

export type FetchEvent = { corrupt?: boolean };

export type SqsEvent = { Records?: { messageId: string; body: string }[] };

export type SqsBatchResponse = { batchItemFailures: { itemIdentifier: string }[] };

/** Body of a parse-queue message. */
export type S3Notification = {
  Event?: string;
  Records?: { s3: { bucket: { name: string }; object: { key: string } } }[];
};

/** ForecastReady detail and body of a cells-queue message. */
export type CellsMessage = { cellIds: string[]; date: string };

/** Body of a push-queue or urgent-queue message. */
export type PushMessage = { notificationId: number };

export type SchedulerEvent = { type: 'scheduled' } | ({ type: 'urgent' } & CellsMessage);

// Notifications

export type NotificationType = 'daily' | 'urgent';

export type NotificationStatus = 'queued' | 'sent';

// HTTP API

export type LocationView = Pick<Location, 'slug' | 'city' | 'cellId' | 'boundary' | 'user'> & {
  forecast: ForecastData | null;
  advice: Advice | null;
};

export type LocationsResponse = { now: string; date: string; locations: LocationView[] };

/** TDate is Date on the server and an ISO string once serialized. */
export type NotificationView<TDate = string> = {
  id: number;
  type: NotificationType;
  title: string;
  body: string;
  status: NotificationStatus;
  date: string;
  createdAt: TDate;
  sentAt: TDate | null;
};

export type NotificationsResponse<TDate = string> = { notifications: NotificationView<TDate>[] };

export type ChatContext = { city: string; now: string; advice: Advice | null };

export type ChatResponse = { answer: string; source: 'claude' | 'mock'; context: ChatContext };

export type RunPipelineResponse = { status: 'accepted' };

export type ErrorResponse = { error: string };
