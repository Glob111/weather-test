import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { EventBridgeClient } from '@aws-sdk/client-eventbridge';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import type { CellsMessage, FetchEvent, PushMessage, SchedulerEvent } from './types.ts';

// Inside a LocalStack Lambda, AWS_ENDPOINT_URL is set automatically.
const base = {
  region: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.AWS_ENDPOINT_URL ? { endpoint: process.env.AWS_ENDPOINT_URL } : {}),
};

export const s3 = new S3Client({ ...base, forcePathStyle: true });
export const sqs = new SQSClient(base);
export const eventBridge = new EventBridgeClient(base);
export const lambda = new LambdaClient(base);

export const sendMessage = (queueUrl: string | undefined, body: CellsMessage | PushMessage) =>
  sqs.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(body) }));

export const invokeAsync = (functionName: string, payload: FetchEvent | SchedulerEvent) =>
  lambda.send(new InvokeCommand({
    FunctionName: functionName,
    InvocationType: 'Event',
    Payload: Buffer.from(JSON.stringify(payload)),
  }));
