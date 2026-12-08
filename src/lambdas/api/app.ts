import express, { type NextFunction, type Request, type Response } from 'express';
import { LOCATIONS } from '../../shared/locations.ts';
import { now } from '../../shared/time.ts';
import { askClaude, mockAnswer, type ClaudeClient } from './chat.ts';
import type {
  Advice, ChatResponse, ErrorResponse, FetchEvent, ForecastData, LocationsResponse,
  NotificationStatus, NotificationsResponse, NotificationType, NotificationView, RunPipelineResponse,
} from '../../shared/types.ts';

const ORIGIN = 'http://localhost:8080';

type ForecastRow = { data: unknown };

/** The part of PrismaClient that the API uses. */
export type ApiDb = {
  forecast: {
    findUnique(args: { where: { cellId_date: { cellId: string; date: string } } }): PromiseLike<ForecastRow | null>;
  };
  user: {
    // location is present when included
    findUnique(args: { where: { id: number }; include?: { location: true } }): PromiseLike<
      { cellId: string; location?: { city: string } } | null
    >;
  };
  notification: {
    findMany(args: {
      where: { userId: number; date: string };
      orderBy: ({ createdAt: 'desc' } | { id: 'desc' })[];
    }): PromiseLike<
      (Omit<NotificationView<Date>, 'type' | 'status'> & { type: string; status: string })[]
    >;
  };
};

export type AppDeps = {
  prisma: ApiDb;
  getAdvice: (cellId: string, date: string) => Promise<Advice | null>;
  invokeAsync: (functionName: string, payload: FetchEvent) => Promise<unknown>;
  /** null without an API key */
  anthropic: ClaudeClient | null;
  model: string;
  fetchFunction: string;
};

const parseUserId = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647 ? value : null;

const pickForecast = (row: ForecastRow | null): ForecastData | null => {
  if (!row) return null;
  const data = row.data as Partial<ForecastData>;
  return { hourly: data.hourly ?? [], alerts: data.alerts ?? [] };
};

const fail = (res: Response, status: number, error: string): void => {
  const body: ErrorResponse = { error };
  res.status(status).json(body);
};

export function createApp({ prisma, getAdvice, invokeAsync, anthropic, model, fetchFunction }: AppDeps) {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    // The path may arrive as /api/.., /local/api/.. or /restapis/weather/local/_user_request_/api/..
    const [path] = req.url.split('?');
    const start = path.indexOf('/api/');
    if (start > 0) req.url = req.url.slice(start);

    res.set({
      'Access-Control-Allow-Origin': ORIGIN,
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    });
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  const findForecast = (cellId: string, date: string) => prisma.forecast.findUnique({ where: { cellId_date: { cellId, date } } });
  const findAdvice = async (cellId: string, date: string) => {
    try {
      return await getAdvice(cellId, date);
    } catch (err) {
      console.error('advice cache unavailable:', (err as Error).message);
      return null;
    }
  };

  app.get('/api/locations', async (req, res) => {
    const { date, time } = now();
    const locations = await Promise.all(LOCATIONS.map(async ({ slug, city, cellId, boundary, user }) => {
      const [row, advice] = await Promise.all([findForecast(cellId, date), findAdvice(cellId, date)]);
      return { slug, city, cellId, boundary, user, forecast: pickForecast(row), advice };
    }));
    const body: LocationsResponse = { now: time, date, locations };
    res.json(body);
  });

  app.get('/api/users/:userId/notifications', async (req, res) => {
    const userId = /^\d+$/.test(req.params.userId) ? parseUserId(Number(req.params.userId)) : null;
    if (!userId) return fail(res, 400, 'Некоректний userId');
    if (!(await prisma.user.findUnique({ where: { id: userId } }))) return fail(res, 404, 'Користувача не знайдено');
    const rows = await prisma.notification.findMany({
      where: { userId, date: now().date },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const response: NotificationsResponse<Date> = {
      notifications: rows.map(({ id, type, title, body, status, date, createdAt, sentAt }) => ({
        id,
        type: type as NotificationType,
        title,
        body,
        status: status as NotificationStatus,
        date,
        createdAt,
        sentAt,
      })),
    };
    res.json(response);
  });

  app.post('/api/chat', async (req, res) => {
    const input = req.body as { userId?: unknown; message?: unknown } | undefined;
    const userId = parseUserId(input?.userId);
    const message = typeof input?.message === 'string' ? input.message.trim() : '';
    if (!userId) return fail(res, 400, 'Некоректний userId');
    if (!message || message.length > 1000) return fail(res, 400, 'message має містити від 1 до 1000 символів');

    const user = await prisma.user.findUnique({ where: { id: userId }, include: { location: true } });
    if (!user?.location) return fail(res, 404, 'Користувача не знайдено');

    const { date, time } = now();
    const [row, advice] = await Promise.all([findForecast(user.cellId, date), findAdvice(user.cellId, date)]);
    const city = user.location.city;
    const data = { city, date, now: time, advice, forecast: pickForecast(row) };

    let answer: string | undefined;
    let source: ChatResponse['source'] = 'mock';
    if (anthropic) {
      try {
        answer = await askClaude({ client: anthropic, model, context: data, message });
        source = 'claude';
      } catch (err) {
        const { status, message: reason } = err as Error & { status?: number };
        console.error('Claude call failed:', status ?? '', reason);
      }
    }
    answer ??= mockAnswer(data);
    const response: ChatResponse = { answer, source, context: { city, now: time, advice } };
    res.json(response);
  });

  app.post('/api/dev/run-pipeline', async (req, res) => {
    await invokeAsync(fetchFunction, {});
    const body: RunPipelineResponse = { status: 'accepted' };
    res.status(202).json(body);
  });

  app.use((req, res) => fail(res, 404, 'Не знайдено'));
  app.use((err: Error & { status?: number; statusCode?: number }, req: Request, res: Response, next: NextFunction) => {
    const status = err.status ?? err.statusCode;
    if (status !== undefined && status >= 400 && status < 500) return fail(res, 400, 'Некоректний запит');
    console.error(err);
    fail(res, 500, 'Внутрішня помилка сервера');
  });
  return app;
}
