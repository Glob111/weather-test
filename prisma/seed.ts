import { PrismaClient } from '@prisma/client';
import { pathToFileURL } from 'node:url';
import { LOCATIONS } from '../src/shared/locations.ts';

/** Idempotent seed; also used by the AWS `migrate` Lambda. */
export async function seed(prisma: PrismaClient) {
  for (const { cellId, slug, city, lat, lng, user } of LOCATIONS) {
    const location = { slug, city, lat, lng };
    await prisma.location.upsert({ where: { cellId }, update: location, create: { cellId, ...location } });
    // Prisma cannot write Unsupported fields, so geom is set with raw SQL.
    await prisma.$executeRaw`
      UPDATE "Location"
      SET geom = ST_SetSRID(ST_MakePoint(${lng}::float8, ${lat}::float8), 4326)::geography
      WHERE "cellId" = ${cellId}`;

    const data = { name: user.name, cellId, pushToken: `mock-token-${user.id}` };
    await prisma.user.upsert({ where: { id: user.id }, update: data, create: { id: user.id, ...data } });
  }
  console.log(`Seed: ${LOCATIONS.length} locations and users`);
}

// run as a script: node --import tsx prisma/seed.ts
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const prisma = new PrismaClient();
  try {
    await seed(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
