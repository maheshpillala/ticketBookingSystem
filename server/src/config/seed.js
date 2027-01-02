import 'dotenv/config';
import pg from 'pg';
import { films, rows, schedule, prices } from '../domain/cinema.js';

// Safe to rerun to extend the calendar. Never reset seats, customer data or bookings.
import { pathToFileURL } from 'node:url';
export async function seed() {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  async function ensure(table, values, keys) {
    const names = Object.keys(values);
    const where = keys.map((k, i) => k + '=$' + (i + 1)).join(' AND ');
    const found = await db.query(
      'SELECT id FROM ' + table + ' WHERE ' + where,
      keys.map((k) => values[k]),
    );
    if (found.rowCount) return found.rows[0].id;
    const slots = names.map((_, i) => '$' + (i + 1));
    const added = await db.query(
      'INSERT INTO ' + table + ' (' + names + ') VALUES (' + slots + ') RETURNING id',
      Object.values(values),
    );
    return added.rows[0].id;
  }

  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(6102831)');
    for (const film of films) {
      const { id, ...details } = film;
      const movie_id = await ensure('movies', details, ['title']);
      for (const venue of schedule(film)) {
        const city_id = await ensure('cities', { name: venue.city_name }, ['name']);
        const venue_id = await ensure(
          'venues',
          {
            city_id,
            name: venue.venue_name,
            address: venue.venue_address,
            total_screens: films.length,
          },
          ['name', 'city_id'],
        );
        const screen_id = await ensure(
          'screens',
          { venue_id, name: 'Showtime ' + id, total_seats: 80 },
          ['venue_id', 'name'],
        );
        for (const row of rows) {
          await db.query(
            `INSERT INTO seats(screen_id,row_label,seat_type,seat_number)
          SELECT $1,$2,$3,generate_series(1,10) ON CONFLICT DO NOTHING`,
            [screen_id, row.row_label, row.seat_type],
          );
        }
        for (const show of venue.shows) {
          const show_id = await ensure(
            'shows',
            {
              screen_id,
              movie_id,
              show_time: show.show_time,
              price_regular: prices.regular,
              price_premium: prices.premium,
              price_vip: prices.vip,
            },
            ['screen_id', 'show_time'],
          );
          await db.query(
            `INSERT INTO show_seats(show_id,seat_id)
          SELECT $1,id FROM seats WHERE screen_id=$2 ON CONFLICT DO NOTHING`,
            [show_id, screen_id],
          );
        }
      }
    }
    await db.query('COMMIT');
    console.log('Demo schedule ready for today and the next three days.');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await seed();
