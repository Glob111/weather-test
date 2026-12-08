// AWS only: Terraform passes Secrets Manager ARNs instead of plain values. Without them (LocalStack,
// compose, tests) this module does nothing. Import it first in a Lambda entry: the top-level await
// fills process.env before config.ts and the Prisma client read it.
const env = process.env;

if (env.DATABASE_SECRET_ARN || env.ANTHROPIC_SECRET_ARN) {
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient({});
  const read = async (arn: string) => (await client.send(new GetSecretValueCommand({ SecretId: arn }))).SecretString ?? '';

  if (env.DATABASE_SECRET_ARN && !env.DATABASE_URL) {
    // RDS-managed master secret: {"username","password"}; host/port/name come from the environment.
    const { username, password } = JSON.parse(await read(env.DATABASE_SECRET_ARN)) as Record<string, string>;
    const auth = `${encodeURIComponent(username)}:${encodeURIComponent(password)}`;
    env.DATABASE_URL = `postgresql://${auth}@${env.DB_HOST}:${env.DB_PORT || '5432'}/${env.DB_NAME}?sslmode=require`;
  }
  if (env.ANTHROPIC_SECRET_ARN && !env.ANTHROPIC_API_KEY) {
    // an empty or missing secret leaves the key unset: the chat falls back to the rule-based answer
    try {
      env.ANTHROPIC_API_KEY = (await read(env.ANTHROPIC_SECRET_ARN)).trim();
    } catch (e) {
      console.warn(`[secrets] Claude key not available: ${(e as Error).name}`);
    }
  }
}

export {};
