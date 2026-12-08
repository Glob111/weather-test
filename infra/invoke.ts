// Invokes a Lambda synchronously and prints the result; fails on a function error.
// Usage: tsx infra/invoke.ts <function> [json-payload]. Uses AWS_ENDPOINT_URL if set (LocalStack).
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';

const [name, payload = '{}'] = process.argv.slice(2);
if (!name) throw new Error('usage: invoke.ts <function> [payload]');
const lambda = new LambdaClient({});
const res = await lambda.send(new InvokeCommand({ FunctionName: name, Payload: Buffer.from(payload) }));
const body = Buffer.from(res.Payload ?? []).toString();
if (res.FunctionError) throw new Error(`${name} failed: ${body}`);
console.log(`[invoke] ${name}: ${body}`);
