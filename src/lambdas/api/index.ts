/**
 * Lambda: api
 * Trigger: API Gateway REST proxy (ANY /{proxy+}); Express app wrapped by serverless-http.
 * Does:    serves the test page (locations, notifications) and the chat: user from the DB,
 *          advice from Redis, answer from Claude or a rule-based fallback (see app.ts, chat.ts).
 */
import '../../shared/secrets.ts'; // must stay the first import (AWS secrets -> env)
import serverless from 'serverless-http';
import { config } from '../../shared/config.ts';
import { getAdvice } from '../../shared/cache.ts';
import { invokeAsync } from '../../shared/aws.ts';
import { createApp } from './app.ts';
import { createClient } from './chat.ts';

let cached: ReturnType<typeof build> | undefined;
async function build() {
  // Lazy import: tests do not need a generated Prisma client.
  const { prisma } = await import('../../shared/db.ts');
  return serverless(createApp({
    prisma,
    getAdvice,
    invokeAsync,
    anthropic: config.anthropicApiKey ? createClient(config.anthropicApiKey) : null,
    model: config.claudeModel,
    fetchFunction: config.fetchFunction,
  }));
}

export async function handler(event: object, context: object = {}) {
  cached ??= build();
  return (await cached)(event, context);
}
