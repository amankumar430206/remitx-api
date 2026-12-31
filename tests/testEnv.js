// Points the test run at its own database and Redis index, never the ones in .env.
// Integration tests delete rows by whole tenant, so anything else is refused.
import { readFileSync } from 'fs';
import dotenv from 'dotenv';

const fromDotenv = () => {
  try {
    return dotenv.parse(readFileSync(new URL('../.env', import.meta.url)));
  } catch {
    return {};
  }
};

export const testEnv = () => {
  const file = fromDotenv();

  let postgres = process.env.TEST_POSTGRES_URL;
  if (!postgres) {
    // Same server as development, database name plus "_test"
    const url = new URL(file.POSTGRES_URL || 'postgresql://remitx:remitx_dev@localhost:5433/remitx');
    if (!url.pathname.endsWith('_test')) url.pathname += '_test';
    postgres = url.href;
  }

  const database = new URL(postgres).pathname.slice(1);
  if (!/_test(_\d+)?$/.test(database)) {
    throw new Error(`Refusing to run tests against database "${database}": its name must end in "_test"`);
  }

  let redis = process.env.TEST_REDIS_URL;
  if (!redis) {
    const url = new URL(file.REDIS_URL || 'redis://localhost:6379');
    url.pathname = '/15';
    redis = url.href;
  }

  return { POSTGRES_URL: postgres, REDIS_URL: redis };
};
