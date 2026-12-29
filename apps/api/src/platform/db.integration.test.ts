import { afterAll, beforeAll, expect, it } from 'vitest';
import { startTestDatabase, type TestDatabase } from '../testing/database.js';

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
});

afterAll(async () => {
  await db?.close();
});

/** Ends every connection of the app, as a restart of PostgreSQL does. */
async function dropConnections(): Promise<void> {
  const { rowCount } = await db.owner.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app'`
  );
  expect(rowCount).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 200));
}

// Without a listener, node turns a lost connection into a crash of the whole process.
it('survives losing a connection that nobody is using', async () => {
  await db.pool.query('SELECT 1');
  await dropConnections();
  expect((await db.pool.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
});

it('survives losing a connection between two queries of a request', async () => {
  const client = await db.pool.connect();
  await client.query('SELECT 1');
  await dropConnections();
  await expect(client.query('SELECT 1')).rejects.toThrow();
  client.release();
  expect((await db.pool.query('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
});
