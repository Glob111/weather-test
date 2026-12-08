// Packages a Lambda into a zip: esbuild bundle + (if needed) Prisma client with the Lambda engine.
import { build } from 'esbuild';
import archiver, { type Archiver } from 'archiver';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';

// The deployer and the Lambda containers run on the host architecture.
export type Architecture = 'arm64' | 'x86_64';
export const architecture: Architecture = process.arch === 'arm64' ? 'arm64' : 'x86_64';
// Prisma query engine per Lambda architecture (both are in binaryTargets in prisma/schema.prisma)
const engines: Record<Architecture, string> = {
  arm64: 'libquery_engine-linux-arm64-openssl-3.0.x.so.node',
  x86_64: 'libquery_engine-rhel-openssl-3.0.x.so.node',
};

// fixed entry dates: the same code gives the same zip bytes (Terraform source_code_hash stays stable)
const date = new Date('2000-01-01T00:00:00Z');
// append (not zip.file): entries keep their order, so the zip bytes are reproducible
const add = (zip: Archiver, file: string, name: string) => zip.append(readFileSync(file), { name, date });

function addPrisma(zip: Archiver, engine: string): void {
  const generated = 'node_modules/.prisma/client';
  if (!existsSync(path.join(generated, engine))) {
    throw new Error(`Missing ${generated}/${engine}: check binaryTargets in prisma/schema.prisma`);
  }
  for (const file of readdirSync(generated).sort()) {
    if (/\.(js|json|prisma)$/.test(file) || file === engine) {
      add(zip, path.join(generated, file), `${generated}/${file}`);
    }
  }
  const client = 'node_modules/@prisma/client';
  for (const file of readdirSync(client).sort()) {
    if (/\.(js|mjs|json)$/.test(file)) add(zip, path.join(client, file), `${client}/${file}`);
  }
  add(zip, `${client}/runtime/library.js`, `${client}/runtime/library.js`);
}

export async function packageLambda(name: string, arch: Architecture = architecture): Promise<Buffer> {
  const result = await build({
    entryPoints: [`src/lambdas/${name}/index.ts`],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['@prisma/client', '.prisma/*'],
    // CJS dependencies inside an ESM bundle need require/__dirname
    banner: {
      js: [
        "import { createRequire as __createRequire } from 'node:module';",
        "import { fileURLToPath as __toPath } from 'node:url';",
        "import { dirname as __dirOf } from 'node:path';",
        'const require = __createRequire(import.meta.url);',
        'const __filename = __toPath(import.meta.url);',
        'const __dirname = __dirOf(__filename);',
      ].join('\n'),
    },
    outfile: 'index.mjs',
    write: false,
    metafile: true,
    logLevel: 'warning',
  });

  const zip = archiver('zip', { zlib: { level: 6 } });
  const done = buffer(zip);
  zip.append(Buffer.from(result.outputFiles[0].contents), { name: 'index.mjs', date });
  const usesPrisma = Object.values(result.metafile.outputs)
    .some((o) => o.imports.some((i) => i.external && i.path.includes('prisma')));
  if (usesPrisma) addPrisma(zip, engines[arch]);
  // the migrate Lambda (AWS) applies the SQL migrations itself
  if (name === 'migrate') {
    const files = readdirSync('prisma/migrations', { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
    for (const f of files.map((f) => path.join(f.parentPath, f.name)).sort()) add(zip, f, f);
  }
  await zip.finalize();
  return done;
}
