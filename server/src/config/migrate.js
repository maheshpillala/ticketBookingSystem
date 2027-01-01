/**
 * Database Migration Script
 * Reads schema.sql and executes it against PostgreSQL
 * Usage: npm run migrate
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { Client } = pg;

async function migrate() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    console.log('🔄 Connecting to PostgreSQL...');
    await client.connect();

    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf-8');

    console.log('🔄 Running migrations...');
    await client.query(schema);

    console.log('✅ Database migration completed successfully!');
    console.log('   Tables created: users, cities, venues, screens, seats,');
    console.log('   movies, shows, show_seats, bookings, booking_seats, payments');
  } catch (err) {
    console.error('❌ Migration failed:', err.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

migrate();
