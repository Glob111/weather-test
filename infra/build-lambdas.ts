// Builds the Lambda zips for Terraform into build/lambda/<arch>/<name>.zip (reuses package-lambda.ts).
// Usage: tsx infra/build-lambdas.ts [arm64|x86_64]   (default: host architecture, as LocalStack needs)
import { mkdirSync, writeFileSync } from 'node:fs';
import { packageLambda, architecture, type Architecture } from './package-lambda.ts';

const FUNCTIONS = ['fetch', 'parse', 'dispatcher', 'advice', 'scheduler', 'push', 'api', 'migrate'];
const arg = process.argv[2] ?? architecture;
if (arg !== 'arm64' && arg !== 'x86_64') throw new Error(`unknown architecture ${arg}`);
const arch: Architecture = arg;

const dir = `build/lambda/${arch}`;
mkdirSync(dir, { recursive: true });
for (const name of FUNCTIONS) {
  const zip = await packageLambda(name, arch);
  writeFileSync(`${dir}/${name}.zip`, zip);
  console.log(`[build] ${dir}/${name}.zip (${(zip.length / 1e6).toFixed(1)} MB)`);
}
