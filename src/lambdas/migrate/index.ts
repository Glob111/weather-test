/**
 * Lambda: migrate (AWS only; LocalStack/compose use `prisma migrate deploy` in the deployer image)
 * Trigger: manual invoke after `terraform apply` (infra/terraform/scripts/aws.sh migrate).
 * Does:    applies prisma/migrations/<name>/migration.sql that are not yet applied, recording them in
 *          `_prisma_migrations` the way Prisma does (so `prisma migrate deploy` stays compatible), then seeds.
 */
import '../../shared/secrets.ts'; // must stay the first import (AWS secrets -> env)
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { prisma } from '../../shared/db.ts';
import { seed } from '../../../prisma/seed.ts';

// package-lambda.ts copies prisma/migrations next to index.mjs
const dir = path.join(process.env.LAMBDA_TASK_ROOT || '.', 'prisma/migrations');

/** Prisma-generated SQL has no functions or dollar quoting: statements end with `;` at a line end. */
export const statements = (sql: string) => sql
  .split(/;\s*$/m)
  .map((s) => s.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').trim())
  .filter(Boolean);

export async function handler() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ,
    "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
  const done = new Set((await prisma.$queryRawUnsafe<{ migration_name: string }[]>(
    `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
  )).map((r) => r.migration_name));

  const applied: string[] = [];
  for (const name of readdirSync(dir).filter((n) => !n.includes('.')).sort()) {
    if (done.has(name)) continue;
    const sql = readFileSync(path.join(dir, name, 'migration.sql'), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    await prisma.$transaction(async (tx) => {
      for (const statement of statements(sql)) await tx.$executeRawUnsafe(statement);
      await tx.$executeRawUnsafe(
        `INSERT INTO "_prisma_migrations" (id, checksum, migration_name, finished_at, applied_steps_count)
         VALUES ($1, $2, $3, now(), 1)`, randomUUID(), checksum, name,
      );
    }, { timeout: 120_000 });
    applied.push(name);
  }
  await seed(prisma);
  const result = { applied, alreadyApplied: [...done] };
  console.log(`[migrate] ${JSON.stringify(result)}`);
  return result;
}
