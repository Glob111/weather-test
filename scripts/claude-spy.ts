/**
 * Claude spy: a local stand-in for the Anthropic Messages API, for testing the chat without an API key.
 *
 * Runs on the host (not in Docker), because it calls the Claude Code CLI (`claude -p`) with the
 * user's own Claude Code login. Every request becomes a fresh headless Claude Code run:
 *   - no tools, no MCP servers, nothing saved to disk (`--no-session-persistence`);
 *   - an empty temporary working directory;
 *   - the request's system prompt replaces Claude Code's own.
 * Requests are kept in memory only and logged to the console in short form.
 *
 * It answers in the Messages API format, so the `api` Lambda needs no code change:
 * the Anthropic SDK picks up ANTHROPIC_BASE_URL from the environment.
 *
 * Usage: `npm run spy`, then start the stack with `npm run up:spy` (see README).
 * This only checks the app's side of the integration. It does not verify the real API:
 * the key, the model name, `effort` or the fallback beta.
 */
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.SPY_PORT || 8787);
const MODEL_OVERRIDE = process.env.SPY_MODEL || '';
const CLI_TIMEOUT_MS = 25_000;
const MAX_BODY = 1_000_000;

type TextBlock = { type: string; text?: string };
type MessagesRequest = {
  model?: string;
  system?: string | TextBlock[];
  messages?: { role: string; content: string | TextBlock[] }[];
};

const text = (value: string | TextBlock[] | undefined): string =>
  typeof value === 'string' ? value : (value ?? []).map((b) => b.text ?? '').join('');

function runClaude(system: string, prompt: string, model: string): Promise<string> {
  const cwd = mkdtempSync(join(tmpdir(), 'claude-spy-'));
  const args = ['-p', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
    '--output-format', 'text', '--system-prompt', system];
  if (model) args.push('--model', model);

  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), CLI_TIMEOUT_MS);
    child.stdout.on('data', (d: Buffer) => { out += d; });
    child.stderr.on('data', (d: Buffer) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      rmSync(cwd, { recursive: true, force: true });
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error(`claude exited with ${code}: ${err.trim().slice(0, 300)}`));
    });
    child.stdin.end(prompt);
  });
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk;
      if (body.length > MAX_BODY) reject(new Error('Request too large'));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

const send = (res: ServerResponse, status: number, body: object) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const apiError = (res: ServerResponse, status: number, message: string) =>
  send(res, status, { type: 'error', error: { type: status === 404 ? 'not_found_error' : 'api_error', message } });

createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url?.startsWith('/v1/messages')) {
    apiError(res, 404, `Spy only implements POST /v1/messages (got ${req.method} ${req.url})`);
    return;
  }
  const started = Date.now();
  try {
    const request = JSON.parse(await readBody(req)) as MessagesRequest;
    const messages = request.messages ?? [];
    const prompt = messages.map((m) => (messages.length > 1 ? `${m.role}: ` : '') + text(m.content)).join('\n\n');
    const model = MODEL_OVERRIDE || request.model || '';

    console.log(`→ ${model || 'default model'} | ${prompt.replace(/\s+/g, ' ').slice(0, 120)}`);
    const answer = await runClaude(text(request.system), prompt, model);
    console.log(`← ${((Date.now() - started) / 1000).toFixed(1)} s | ${answer.replace(/\s+/g, ' ').slice(0, 120)}`);

    send(res, 200, {
      id: `msg_spy_${randomUUID()}`,
      type: 'message',
      role: 'assistant',
      model: model || 'claude-code-default',
      content: [{ type: 'text', text: answer }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    });
  } catch (error) {
    console.error(`✗ ${((Date.now() - started) / 1000).toFixed(1)} s |`, (error as Error).message);
    apiError(res, 500, (error as Error).message);
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Claude spy listening on http://127.0.0.1:${PORT} (containers: http://host.docker.internal:${PORT})`);
});
