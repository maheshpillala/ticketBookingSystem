-- ============================================================
-- Online Ticket Booking System — Database Schema
-- PostgreSQL
-- ============================================================

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- 1. USERS
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    phone VARCHAR(15),
    role VARCHAR(20) DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 2. CITIES
-- ============================================================
CREATE TABLE IF NOT EXISTS cities (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    state VARCHAR(100),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 3. VENUES / THEATRES
-- ============================================================
CREATE TABLE IF NOT EXISTS venues (
    id SERIAL PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
    address TEXT,
    total_screens INTEGER DEFAULT 1,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 4. SCREENS (within a venue)
-- ============================================================
CREATE TABLE IF NOT EXISTS screens (
    id SERIAL PRIMARY KEY,
    venue_id INTEGER NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,           -- "Screen 1", "IMAX", "Gold"
    total_seats INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 5. SEATS (fixed layout per screen)
-- ============================================================
CREATE TABLE IF NOT EXISTS seats (
    id SERIAL PRIMARY KEY,
    screen_id INTEGER NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
    row_label CHAR(1) NOT NULL,          -- 'A', 'B', 'C', ...
    seat_number INTEGER NOT NULL,        -- 1, 2, 3, ...
    seat_type VARCHAR(20) DEFAULT 'regular' CHECK (seat_type IN ('regular', 'premium', 'vip')),
    UNIQUE(screen_id, row_label, seat_number)
);

-- ============================================================
-- 6. MOVIES / EVENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS movies (
    id SERIAL PRIMARY KEY,
    title VARCHAR(300) NOT NULL,
    description TEXT,
    duration_minutes INTEGER,
    genre VARCHAR(100),
    language VARCHAR(50),
    rating VARCHAR(10),                  -- 'U', 'UA', 'A', 'R'
    poster_url TEXT,
    release_date DATE,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 7. SHOWS (a movie playing at a screen at a specific time)
-- ============================================================
CREATE TABLE IF NOT EXISTS shows (
    id SERIAL PRIMARY KEY,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    screen_id INTEGER NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
    show_time TIMESTAMP WITH TIME ZONE NOT NULL,
    price_regular DECIMAL(10, 2) NOT NULL DEFAULT 0,
    price_premium DECIMAL(10, 2) NOT NULL DEFAULT 0,
    price_vip DECIMAL(10, 2) NOT NULL DEFAULT 0,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE(screen_id, show_time)         -- No two shows at the same screen & time
);

-- ============================================================
-- 8. SHOW SEATS (per-show seat availability + locking)
-- ============================================================
CREATE TABLE IF NOT EXISTS show_seats (
    id SERIAL PRIMARY KEY,
    show_id INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    seat_id INTEGER NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
    status VARCHAR(20) DEFAULT 'available' CHECK (status IN ('available', 'locked', 'booked')),
    locked_at TIMESTAMP WITH TIME ZONE,
    locked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    version INTEGER DEFAULT 0,           -- Optimistic locking version
    UNIQUE(show_id, seat_id)             -- Each seat appears once per show
);

-- ============================================================
-- 9. BOOKINGS
-- ============================================================
CREATE TABLE IF NOT EXISTS bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    show_id INTEGER NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    total_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'failed', 'cancelled')),
    payment_id VARCHAR(255),
    booked_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE   -- Auto-cancel if not paid by this time
);

-- ============================================================
-- 10. BOOKING SEATS (many-to-many: booking ↔ show_seats)
-- ============================================================
CREATE TABLE IF NOT EXISTS booking_seats (
    id SERIAL PRIMARY KEY,
    booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    show_seat_id INTEGER NOT NULL REFERENCES show_seats(id) ON DELETE CASCADE,
    price DECIMAL(10, 2) NOT NULL DEFAULT 0
);

-- ============================================================
-- 11. PAYMENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    amount DECIMAL(10, 2) NOT NULL,
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed', 'refunded')),
    payment_method VARCHAR(50),
    idempotency_key VARCHAR(255) UNIQUE,  -- Prevent duplicate payments
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);


-- ============================================================
-- INDEXES — Performance Optimization
-- ============================================================

-- Users
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- Movies
CREATE INDEX IF NOT EXISTS idx_movies_is_active ON movies(is_active);
CREATE INDEX IF NOT EXISTS idx_movies_release_date ON movies(release_date);
CREATE INDEX IF NOT EXISTS idx_movies_genre ON movies(genre);
CREATE INDEX IF NOT EXISTS idx_movies_language ON movies(language);

-- Venues
CREATE INDEX IF NOT EXISTS idx_venues_city_id ON venues(city_id);

-- Shows
CREATE INDEX IF NOT EXISTS idx_shows_movie_id ON shows(movie_id);
CREATE INDEX IF NOT EXISTS idx_shows_screen_id ON shows(screen_id);
CREATE INDEX IF NOT EXISTS idx_shows_show_time ON shows(show_time);
CREATE INDEX IF NOT EXISTS idx_shows_movie_time ON shows(movie_id, show_time);    -- Compound index for "shows for movie X on date Y"
CREATE INDEX IF NOT EXISTS idx_shows_is_active ON shows(is_active);

-- Show Seats (most queried table)
CREATE INDEX IF NOT EXISTS idx_show_seats_show_id ON show_seats(show_id);
CREATE INDEX IF NOT EXISTS idx_show_seats_status ON show_seats(status);
CREATE INDEX IF NOT EXISTS idx_show_seats_show_status ON show_seats(show_id, status);  -- Compound: "available seats for show X"
CREATE INDEX IF NOT EXISTS idx_show_seats_locked_at ON show_seats(locked_at);          -- For stale lock cleanup cron

-- Bookings
CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings(user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_show_id ON bookings(show_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_expires_at ON bookings(expires_at);            -- For pending booking cleanup cron

-- Payments
CREATE INDEX IF NOT EXISTS idx_payments_booking_id ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_payments_idempotency_key ON payments(idempotency_key);
