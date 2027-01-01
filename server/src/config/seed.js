/**
 * Database Seed Script
 * Populates the database with sample data for development/testing
 * Usage: npm run seed
 */
import pg from 'pg';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

const { Client } = pg;

async function seed() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    console.log('🔄 Connecting to PostgreSQL...');
    await client.connect();

    // ── 1. Seed Cities ──
    console.log('🌆 Seeding cities...');
    await client.query(`
      INSERT INTO cities (name, state) VALUES
        ('Mumbai', 'Maharashtra'),
        ('Delhi', 'Delhi'),
        ('Bangalore', 'Karnataka'),
        ('Hyderabad', 'Telangana'),
        ('Chennai', 'Tamil Nadu'),
        ('Pune', 'Maharashtra')
      ON CONFLICT DO NOTHING;
    `);

    // ── 2. Seed Admin User ──
    console.log('👤 Seeding admin user...');
    const adminPassword = await bcrypt.hash('admin123', 12);
    const userPassword = await bcrypt.hash('user123', 12);
    
    await client.query(`
      INSERT INTO users (name, email, password_hash, phone, role) VALUES
        ('Admin User', 'admin@ticketbook.com', $1, '9999999999', 'admin'),
        ('Test User', 'user@ticketbook.com', $2, '8888888888', 'user')
      ON CONFLICT (email) DO NOTHING;
    `, [adminPassword, userPassword]);

    // ── 3. Seed Venues ──
    console.log('🏢 Seeding venues...');
    await client.query(`
      INSERT INTO venues (name, city_id, address, total_screens) VALUES
        ('PVR Phoenix', 1, 'Phoenix Marketcity, Kurla, Mumbai', 5),
        ('INOX Nariman Point', 1, 'Nariman Point, Mumbai', 3),
        ('PVR Select Citywalk', 2, 'Select Citywalk, Saket, Delhi', 6),
        ('INOX Mantri Mall', 3, 'Mantri Square, Malleshwaram, Bangalore', 4),
        ('AMB Cinemas', 4, 'Gachibowli, Hyderabad', 8),
        ('SPI Palazzo', 5, 'Forum Vijaya Mall, Vadapalani, Chennai', 4)
      ON CONFLICT DO NOTHING;
    `);

    // ── 4. Seed Screens ──
    console.log('🖥️  Seeding screens...');
    await client.query(`
      INSERT INTO screens (venue_id, name, total_seats) VALUES
        (1, 'Screen 1', 120),
        (1, 'Screen 2 - IMAX', 200),
        (1, 'Screen 3', 100),
        (2, 'Screen 1', 150),
        (2, 'Screen 2 - Gold', 60),
        (3, 'Screen 1', 180),
        (3, 'Screen 2 - IMAX', 250),
        (4, 'Screen 1', 130),
        (5, 'Screen 1 - IMAX', 300),
        (5, 'Screen 2', 150),
        (6, 'Screen 1', 140)
      ON CONFLICT DO NOTHING;
    `);

    // ── 5. Seed Seats for each screen ──
    console.log('💺 Seeding seats...');
    const screensResult = await client.query('SELECT id, total_seats FROM screens ORDER BY id');
    
    for (const screen of screensResult.rows) {
      const rows = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
      const seatsPerRow = Math.ceil(screen.total_seats / rows.length);
      let totalSeated = 0;

      for (const rowLabel of rows) {
        if (totalSeated >= screen.total_seats) break;
        
        const seatsInThisRow = Math.min(seatsPerRow, screen.total_seats - totalSeated);
        
        for (let seatNum = 1; seatNum <= seatsInThisRow; seatNum++) {
          // First 2 rows = VIP, next 2 = Premium, rest = Regular
          let seatType = 'regular';
          if (rows.indexOf(rowLabel) < 2) seatType = 'vip';
          else if (rows.indexOf(rowLabel) < 4) seatType = 'premium';

          await client.query(`
            INSERT INTO seats (screen_id, row_label, seat_number, seat_type)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (screen_id, row_label, seat_number) DO NOTHING;
          `, [screen.id, rowLabel, seatNum, seatType]);
          
          totalSeated++;
        }
      }
    }

    // ── 6. Seed Movies ──
    console.log('🎬 Seeding movies...');
    await client.query(`
      INSERT INTO movies (title, description, duration_minutes, genre, language, rating, poster_url, release_date, is_active) VALUES
        ('Pushpa 2: The Rule', 'Pushpa Raj returns with more power and drama in this action-packed sequel.', 175, 'Action', 'Telugu', 'UA', 'https://placehold.co/300x450?text=Pushpa+2', '2026-09-15', true),
        ('Jawan 2', 'Shah Rukh Khan returns in another high-octane action thriller.', 160, 'Action', 'Hindi', 'UA', 'https://placehold.co/300x450?text=Jawan+2', '2026-09-20', true),
        ('Stree 3', 'The horror comedy franchise continues with more scares and laughs.', 140, 'Comedy', 'Hindi', 'UA', 'https://placehold.co/300x450?text=Stree+3', '2026-09-10', true),
        ('KGF Chapter 3', 'Rocky returns for one final chapter in this epic saga.', 180, 'Action', 'Kannada', 'A', 'https://placehold.co/300x450?text=KGF+3', '2026-10-01', true),
        ('Avengers: Secret Wars', 'The Avengers assemble for the ultimate battle across the multiverse.', 195, 'Sci-Fi', 'English', 'UA', 'https://placehold.co/300x450?text=Avengers', '2026-09-25', true),
        ('RRR 2', 'The legendary duo returns in another historical action spectacle.', 185, 'Action', 'Telugu', 'UA', 'https://placehold.co/300x450?text=RRR+2', '2026-10-10', false)
      ON CONFLICT DO NOTHING;
    `);

    // ── 7. Seed Shows ──
    console.log('🎭 Seeding shows...');
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dayAfter = new Date();
    dayAfter.setDate(dayAfter.getDate() + 2);

    const formatDate = (date, hour) => {
      const d = new Date(date);
      d.setHours(hour, 0, 0, 0);
      return d.toISOString();
    };

    await client.query(`
      INSERT INTO shows (movie_id, screen_id, show_time, price_regular, price_premium, price_vip) VALUES
        (1, 1, $1, 200, 350, 500),
        (1, 1, $2, 200, 350, 500),
        (1, 2, $3, 300, 500, 750),
        (2, 4, $4, 250, 400, 600),
        (2, 6, $5, 220, 380, 550),
        (3, 3, $6, 180, 300, 450),
        (4, 8, $7, 200, 350, 500),
        (5, 9, $8, 350, 550, 800),
        (5, 7, $9, 300, 500, 700),
        (1, 1, $10, 200, 350, 500),
        (2, 4, $11, 250, 400, 600),
        (3, 3, $12, 180, 300, 450)
      ON CONFLICT (screen_id, show_time) DO NOTHING;
    `, [
      formatDate(tomorrow, 10),  // Show 1: Tomorrow 10 AM
      formatDate(tomorrow, 14),  // Show 2: Tomorrow 2 PM
      formatDate(tomorrow, 18),  // Show 3: Tomorrow 6 PM (IMAX)
      formatDate(tomorrow, 11),  // Show 4: Tomorrow 11 AM
      formatDate(tomorrow, 15),  // Show 5: Tomorrow 3 PM
      formatDate(tomorrow, 12),  // Show 6: Tomorrow 12 PM
      formatDate(tomorrow, 16),  // Show 7: Tomorrow 4 PM
      formatDate(tomorrow, 19),  // Show 8: Tomorrow 7 PM (IMAX)
      formatDate(tomorrow, 21),  // Show 9: Tomorrow 9 PM
      formatDate(dayAfter, 10),  // Show 10: Day after 10 AM
      formatDate(dayAfter, 14),  // Show 11: Day after 2 PM
      formatDate(dayAfter, 18),  // Show 12: Day after 6 PM
    ]);

    // ── 8. Seed Show Seats (create entries for each seat in each show) ──
    console.log('🎫 Seeding show seats (this may take a moment)...');
    const showsResult = await client.query('SELECT s.id as show_id, s.screen_id FROM shows s ORDER BY s.id');
    
    for (const show of showsResult.rows) {
      const seatsResult = await client.query('SELECT id FROM seats WHERE screen_id = $1', [show.screen_id]);
      
      for (const seat of seatsResult.rows) {
        await client.query(`
          INSERT INTO show_seats (show_id, seat_id, status, version)
          VALUES ($1, $2, 'available', 0)
          ON CONFLICT (show_id, seat_id) DO NOTHING;
        `, [show.show_id, seat.id]);
      }
    }

    // ── Summary ──
    const counts = {};
    for (const table of ['users', 'cities', 'venues', 'screens', 'seats', 'movies', 'shows', 'show_seats']) {
      const result = await client.query(`SELECT COUNT(*) FROM ${table}`);
      counts[table] = result.rows[0].count;
    }

    console.log('\n✅ Seed completed successfully!');
    console.log('──────────────────────────────');
    console.log(`   Users:      ${counts.users}`);
    console.log(`   Cities:     ${counts.cities}`);
    console.log(`   Venues:     ${counts.venues}`);
    console.log(`   Screens:    ${counts.screens}`);
    console.log(`   Seats:      ${counts.seats}`);
    console.log(`   Movies:     ${counts.movies}`);
    console.log(`   Shows:      ${counts.shows}`);
    console.log(`   Show Seats: ${counts.show_seats}`);
    console.log('──────────────────────────────');
    console.log('\n🔑 Test Credentials:');
    console.log('   Admin: admin@ticketbook.com / admin123');
    console.log('   User:  user@ticketbook.com / user123');

  } catch (err) {
    console.error('❌ Seed failed:', err.message);
    console.error(err.stack);
    process.exit(1);
  } finally {
    await client.end();
  }
}

seed();
