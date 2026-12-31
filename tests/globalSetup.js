// Creates a new, seeded database for each run. Nothing existing is touched or dropped.
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import knex from 'knex';
import { testEnv } from './testEnv.js';

const root = fileURLToPath(new URL('..', import.meta.url));

export default async () => {
  const url = new URL(testEnv().POSTGRES_URL);
  const database = `${url.pathname.slice(1).replace(/_\d+$/, '')}_${Date.now()}`;

  url.pathname = '/postgres';
  const server = knex({ client: 'pg', connection: url.href });
  try {
    await server.raw('CREATE DATABASE ??', [database]);
  } finally {
    await server.destroy();
  }

  url.pathname = `/${database}`;
  process.env.TEST_POSTGRES_URL = url.href; // picked up by setupEnv.js

  for (const command of ['migrate:latest', 'seed:run']) {
    execFileSync(process.execPath, ['node_modules/knex/bin/cli.js', command], {
      cwd: root,
      env: { ...process.env, ...testEnv(), NODE_ENV: 'development' },
      stdio: 'pipe',
    });
  }
};
