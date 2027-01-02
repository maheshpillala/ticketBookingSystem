import 'dotenv/config';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import pg from 'pg';

// Every API replica can boot at once. A session lock lets exactly one migrate
// while the others wait. A failed file rolls back with its version marker.
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('SELECT pg_advisory_lock(6102830)');
  await db.query(
    'CREATE TABLE IF NOT EXISTS schema_versions (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())',
  );
  const files = [
    'schema.sql',
    'migration_section5.sql',
    ...(await readdir(new URL('./migrations/', import.meta.url)))
      .filter((f) => /^\d+_.*\.sql$/.test(f))
      .sort()
      .map((f) => 'migrations/' + f),
  ];
  for (const version of files) {
    const sql = await readFile(new URL(version, import.meta.url), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const { rows } = await db.query('SELECT checksum FROM schema_versions WHERE version=$1', [
      version,
    ]);
    if (rows[0]) {
      if (rows[0].checksum !== checksum) throw Error('Applied migration changed: ' + version);
      continue;
    }
    await db.query('BEGIN');
    try {
      await db.query(sql);
      await db.query('INSERT INTO schema_versions(version,checksum) VALUES($1,$2)', [
        version,
        checksum,
      ]);
      await db.query('COMMIT');
      console.log('Applied', version);
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  }
} finally {
  await db.end();
}
