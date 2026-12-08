// One-shot deployment to LocalStack. Idempotent: safe to run again.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  S3Client, CreateBucketCommand, PutBucketNotificationConfigurationCommand,
} from '@aws-sdk/client-s3';
import {
  SQSClient, CreateQueueCommand, SetQueueAttributesCommand, GetQueueAttributesCommand,
} from '@aws-sdk/client-sqs';
import {
  LambdaClient, CreateFunctionCommand, GetFunctionCommand, UpdateFunctionCodeCommand,
  UpdateFunctionConfigurationCommand, AddPermissionCommand, InvokeCommand,
  ListEventSourceMappingsCommand, CreateEventSourceMappingCommand, UpdateEventSourceMappingCommand,
  GetEventSourceMappingCommand, waitUntilFunctionActiveV2, waitUntilFunctionUpdatedV2,
} from '@aws-sdk/client-lambda';
import {
  EventBridgeClient, CreateEventBusCommand, PutRuleCommand, PutTargetsCommand, ListTargetsByRuleCommand,
} from '@aws-sdk/client-eventbridge';
import {
  APIGatewayClient, GetRestApiCommand, CreateRestApiCommand, GetResourcesCommand,
  CreateResourceCommand, PutMethodCommand, PutIntegrationCommand, CreateDeploymentCommand,
} from '@aws-sdk/client-api-gateway';
import { packageLambda, architecture } from './package-lambda.ts';
import type { LocationsResponse, SchedulerEvent } from '../src/shared/types.ts';

const env = process.env;
const endpoint = env.AWS_ENDPOINT_URL;
if (!endpoint) throw new Error('AWS_ENDPOINT_URL is not set: this deploys to LocalStack only');
const region = env.AWS_REGION || 'us-east-1';
const account = '000000000000';
const base = { endpoint, region };

const s3 = new S3Client({ ...base, forcePathStyle: true });
const sqs = new SQSClient(base);
const lambda = new LambdaClient(base);
const events = new EventBridgeClient(base);
const apigw = new APIGatewayClient(base);

const BUCKET = 'weather-raw';
const BUS = 'weather-bus';
const API_ID = 'weather';
const STAGE = 'local';
// a queue's visibility timeout cannot be shorter than the consumer Lambda timeout
const CONSUMER_TIMEOUT = 20;
const QUEUES = { parse: 'parse', cells: 'cells', push: 'push', urgent: 'urgent' };
const MAPPINGS = [['parse', 'parse'], ['cells', 'advice'], ['push', 'push'], ['urgent', 'push']];
const FUNCTIONS = ['fetch', 'parse', 'dispatcher', 'advice', 'scheduler', 'push', 'api'];

const queueUrl = (name: string) => `${endpoint}/${account}/${name}`;
const queueArn = (name: string) => `arn:aws:sqs:${region}:${account}:${name}`;
const functionArn = (name: string) => `arn:aws:lambda:${region}:${account}:function:${name}`;
const log = (msg: string) => console.log(`[deploy] ${msg}`);

/** Ignores the "already exists" error. */
async function ignoreExists<T>(promise: Promise<T>, ...names: string[]): Promise<T | undefined> {
  try {
    return await promise;
  } catch (e) {
    if (!names.includes((e as Error).name)) throw e;
  }
}

function database() {
  for (const args of [['prisma', 'generate'], ['prisma', 'migrate', 'deploy']]) {
    execFileSync('npx', args, { stdio: 'inherit' });
  }
  execFileSync('node', ['--import', 'tsx', 'prisma/seed.ts'], { stdio: 'inherit' });
}

async function createQueue(name: string, attributes: Record<string, string>) {
  await sqs.send(new CreateQueueCommand({ QueueName: name }));
  await sqs.send(new SetQueueAttributesCommand({ QueueUrl: queueUrl(name), Attributes: attributes }));
  await sqs.send(new GetQueueAttributesCommand({ QueueUrl: queueUrl(name), AttributeNames: ['QueueArn'] }));
}

async function storage() {
  for (const q of Object.values(QUEUES)) {
    await createQueue(`${q}-dlq`, { MessageRetentionPeriod: '1209600' });
    await createQueue(`${q}-queue`, {
      VisibilityTimeout: String(CONSUMER_TIMEOUT),
      RedrivePolicy: JSON.stringify({ deadLetterTargetArn: queueArn(`${q}-dlq`), maxReceiveCount: 2 }),
    });
  }
  await ignoreExists(s3.send(new CreateBucketCommand({ Bucket: BUCKET })), 'BucketAlreadyOwnedByYou');
  await s3.send(new PutBucketNotificationConfigurationCommand({
    Bucket: BUCKET,
    NotificationConfiguration: {
      QueueConfigurations: [{
        Id: 'raw-to-parse',
        QueueArn: queueArn('parse-queue'),
        Events: ['s3:ObjectCreated:*'],
        Filter: { Key: { FilterRules: [{ Name: 'prefix', Value: 'raw/' }] } },
      }],
    },
  }));
}

function lambdaEnv(name: string): Record<string, string> {
  const vars: Record<string, string> = {
    RAW_BUCKET: BUCKET,
    EVENT_BUS: BUS,
    PARSE_QUEUE_URL: queueUrl('parse-queue'),
    CELLS_QUEUE_URL: queueUrl('cells-queue'),
    PUSH_QUEUE_URL: queueUrl('push-queue'),
    URGENT_QUEUE_URL: queueUrl('urgent-queue'),
    SCHEDULER_FUNCTION: 'scheduler',
    FETCH_FUNCTION: 'fetch',
  };
  if (env.DATABASE_URL) vars.DATABASE_URL = env.DATABASE_URL;
  if (env.REDIS_URL) vars.REDIS_URL = env.REDIS_URL;
  // only the chat in api needs the Anthropic key
  if (name === 'api') {
    if (env.ANTHROPIC_API_KEY) vars.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY;
    if (env.CLAUDE_MODEL) vars.CLAUDE_MODEL = env.CLAUDE_MODEL;
    // set only for the local Claude spy (npm run up:spy); the SDK reads it automatically
    if (env.ANTHROPIC_BASE_URL) vars.ANTHROPIC_BASE_URL = env.ANTHROPIC_BASE_URL;
  }
  return vars;
}

async function deployFunction(name: string) {
  const ZipFile = await packageLambda(name);
  const config = {
    FunctionName: name,
    Runtime: 'nodejs22.x' as const,
    Handler: 'index.handler',
    Role: `arn:aws:iam::${account}:role/lambda-role`,
    Timeout: name === 'api' ? 29 : CONSUMER_TIMEOUT,
    MemorySize: 512,
    Environment: { Variables: lambdaEnv(name) },
  };
  const exists = await ignoreExists(
    lambda.send(new GetFunctionCommand({ FunctionName: name })), 'ResourceNotFoundException',
  );
  const wait = { client: lambda, maxWaitTime: 600, minDelay: 1, maxDelay: 5 };
  if (exists) {
    await lambda.send(new UpdateFunctionConfigurationCommand(config));
    await waitUntilFunctionUpdatedV2(wait, { FunctionName: name });
    await lambda.send(new UpdateFunctionCodeCommand({ FunctionName: name, ZipFile, Architectures: [architecture] }));
    await waitUntilFunctionUpdatedV2(wait, { FunctionName: name });
  } else {
    await lambda.send(new CreateFunctionCommand({ ...config, Architectures: [architecture], Code: { ZipFile } }));
  }
  await waitUntilFunctionActiveV2(wait, { FunctionName: name });
  log(`lambda ${name} Active (${(ZipFile.length / 1e6).toFixed(1)} MB)`);
}

async function eventSourceMappings() {
  for (const [queue, fn] of MAPPINGS) {
    const EventSourceArn = queueArn(`${queue}-queue`);
    const { EventSourceMappings = [] } = await lambda.send(
      new ListEventSourceMappingsCommand({ EventSourceArn, FunctionName: fn }),
    );
    const settings = { BatchSize: 10, FunctionResponseTypes: ['ReportBatchItemFailures' as const] };
    let uuid = EventSourceMappings[0]?.UUID;
    if (uuid) {
      await lambda.send(new UpdateEventSourceMappingCommand({ UUID: uuid, ...settings }));
    } else {
      ({ UUID: uuid } = await lambda.send(
        new CreateEventSourceMappingCommand({ EventSourceArn, FunctionName: fn, ...settings }),
      ));
    }
    for (let i = 0; ; i++) {
      const { State } = await lambda.send(new GetEventSourceMappingCommand({ UUID: uuid }));
      if (State === 'Enabled') break;
      if (i > 60) throw new Error(`mapping ${queue}-queue -> ${fn}: state ${State}`);
      await sleep(1000);
    }
  }
}

type Rule = {
  name: string;
  fn: string;
  bus?: string;
  input?: SchedulerEvent;
  EventPattern?: string;
  ScheduleExpression?: string;
};

async function rule({ name, bus, fn, input, ...definition }: Rule) {
  const { RuleArn } = await events.send(new PutRuleCommand({
    Name: name, EventBusName: bus, State: 'ENABLED', ...definition,
  }));
  await ignoreExists(lambda.send(new AddPermissionCommand({
    FunctionName: fn,
    StatementId: `events-${name}`,
    Action: 'lambda:InvokeFunction',
    Principal: 'events.amazonaws.com',
    SourceArn: RuleArn,
  })), 'ResourceConflictException');
  // LocalStack 4.14 adds one more timer on a repeated PutTargets for a scheduled rule
  // (double runs), so an existing unchanged target is not rewritten.
  const target = { Id: fn, Arn: functionArn(fn), ...(input ? { Input: JSON.stringify(input) } : {}) };
  const { Targets = [] } = await events.send(new ListTargetsByRuleCommand({ Rule: name, EventBusName: bus }));
  if (Targets.some((t) => t.Id === target.Id && t.Arn === target.Arn && t.Input === target.Input)) return;
  const { FailedEntryCount } = await events.send(new PutTargetsCommand({
    Rule: name, EventBusName: bus, Targets: [target],
  }));
  if (FailedEntryCount) throw new Error(`failed to add a target to rule ${name}`);
}

async function eventRules() {
  await ignoreExists(events.send(new CreateEventBusCommand({ Name: BUS })), 'ResourceAlreadyExistsException');
  await rule({
    name: 'forecast-ready',
    bus: BUS,
    fn: 'dispatcher',
    EventPattern: JSON.stringify({ source: ['weather.parse'], 'detail-type': ['ForecastReady'] }),
  });
  await rule({ name: 'fetch-schedule', fn: 'fetch', ScheduleExpression: 'rate(30 minutes)' });
  await rule({
    name: 'scheduler-schedule', fn: 'scheduler', ScheduleExpression: 'rate(5 minutes)', input: { type: 'scheduled' },
  });
}

async function restApi() {
  const existing = await ignoreExists(
    apigw.send(new GetRestApiCommand({ restApiId: API_ID })), 'NotFoundException',
  );
  if (!existing) {
    const { id } = await apigw.send(new CreateRestApiCommand({ name: API_ID, tags: { _custom_id_: API_ID } }));
    if (id !== API_ID) throw new Error(`REST API got id ${id} instead of ${API_ID}`);
  }
  const { items } = await apigw.send(new GetResourcesCommand({ restApiId: API_ID, limit: 500 }));
  const root = items?.find((r) => r.path === '/');
  if (!root) throw new Error('REST API has no root resource');
  const proxy = items?.find((r) => r.path === '/{proxy+}') ?? await apigw.send(
    new CreateResourceCommand({ restApiId: API_ID, parentId: root.id, pathPart: '{proxy+}' }),
  );
  for (const resourceId of [root.id, proxy.id]) {
    const target = { restApiId: API_ID, resourceId, httpMethod: 'ANY' };
    await ignoreExists(
      apigw.send(new PutMethodCommand({ ...target, authorizationType: 'NONE' })), 'ConflictException',
    );
    await apigw.send(new PutIntegrationCommand({
      ...target,
      type: 'AWS_PROXY',
      integrationHttpMethod: 'POST',
      uri: `arn:aws:apigateway:${region}:lambda:path/2015-03-31/functions/${functionArn('api')}/invocations`,
    }));
  }
  await apigw.send(new CreateDeploymentCommand({ restApiId: API_ID, stageName: STAGE }));
}

async function firstRun() {
  const res = await lambda.send(new InvokeCommand({ FunctionName: 'fetch', Payload: Buffer.from('{}') }));
  const body = Buffer.from(res.Payload ?? []).toString();
  if (res.FunctionError) throw new Error(`fetch failed: ${body}`);
  log(`fetch invoked: ${body}`);
}

/** Waits until the pipeline produces advice; only warns, so that web is not blocked. */
async function waitForAdvice() {
  const url = `${endpoint}/restapis/${API_ID}/${STAGE}/_user_request_/api/locations`;
  let last = '';
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await sleep(2000)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      const data = (await res.json()) as Partial<LocationsResponse>;
      if (res.ok && data.locations?.length && data.locations.every((l) => l.advice)) {
        log('forecasts and advice are ready');
        return;
      }
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  log(`WARNING: advice is not ready yet (${last}); check the Lambda logs`);
}

log('database');
database();
log('S3 and SQS');
await storage();
log(`lambdas (${architecture})`);
for (const name of FUNCTIONS) await deployFunction(name);
log('event source mappings, EventBridge, API Gateway');
await eventSourceMappings();
await eventRules();
await restApi();
await firstRun();
await waitForAdvice();
log('done: http://localhost:8080');
