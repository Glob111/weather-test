const env = process.env;

export const config = {
  mockNow: env.MOCK_NOW || '12:00',
  timezone: env.TZ_NAME || 'Europe/Kyiv',
  rawBucket: env.RAW_BUCKET || 'weather-raw',
  parseQueueUrl: env.PARSE_QUEUE_URL,
  cellsQueueUrl: env.CELLS_QUEUE_URL,
  pushQueueUrl: env.PUSH_QUEUE_URL,
  urgentQueueUrl: env.URGENT_QUEUE_URL,
  eventBus: env.EVENT_BUS || 'weather-bus',
  schedulerFunction: env.SCHEDULER_FUNCTION || 'scheduler',
  fetchFunction: env.FETCH_FUNCTION || 'fetch',
  redisUrl: env.REDIS_URL || 'redis://redis:6379',
  anthropicApiKey: env.ANTHROPIC_API_KEY || '',
  claudeModel: env.CLAUDE_MODEL || 'claude-opus-5-5',
};
