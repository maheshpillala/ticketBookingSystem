// Refuse to replace existing credentials. A private file stays on this host.
// The container hostnames in Compose are independent of the local test ports.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const keys = [
  'DB_PASSWORD',
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'SANDBOX_WEBHOOK_SECRET',
  'REPORT_PASSWORD',
  'REPLICA_PASSWORD',
  'GRAFANA_PASSWORD',
];
const lines = keys.map((k) => k + '=' + randomBytes(32).toString('hex'));
lines.push('AUTO_SEED=true');
if (process.argv.includes('--test'))
  lines.push(
    'SHOWTIME_HTTP=127.0.0.1:18091',
    'SHOWTIME_PG_PORT=15495',
    'SHOWTIME_REDIS_PORT=16391',
  );
writeFileSync(
  process.argv.includes('--test') ? '.env.test.local' : 'server/.env',
  lines.join('\n') + '\n',
  { flag: 'wx', mode: 0o600 },
);
