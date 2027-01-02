import AppError from '../utils/AppError.js';

export const films = [
  [
    'Beyond Orbit',
    'Sci-Fi',
    'English',
    148,
    'UA',
    'An astronaut follows a signal across a silent planet and finds a way home that could cost her everything.',
  ],
  [
    'Neon Hour',
    'Thriller',
    'Hindi',
    126,
    'UA',
    'A detective has one rainy night to trace a radio call across Mumbai before its source disappears.',
  ],
  [
    'A Summer Apart',
    'Romance',
    'Telugu',
    119,
    'U',
    'Two childhood friends return to their village just before the monsoon changes their plans.',
  ],
  [
    'The Hollow',
    'Horror',
    'English',
    108,
    'A',
    'A light comes on in an abandoned lodge every night at the same time. One hiker decides to follow it.',
  ],
  [
    'Redline',
    'Action',
    'Kannada',
    134,
    'UA',
    "A retired driver takes her father's vintage coupe back to the mountain race that ended his career.",
  ],
].map(([title, genre, language, duration_minutes, rating, description], i) => ({
  id: i + 1,
  title,
  genre,
  language,
  duration_minutes,
  rating,
  description,
  poster_url: '/films.png#' + i,
}));

export const venues = [
  { venue_name: 'PVR Phoenix', city_name: 'Mumbai', venue_address: 'Phoenix Marketcity, Kurla' },
  {
    venue_name: 'INOX Mantri Mall',
    city_name: 'Bengaluru',
    venue_address: 'Mantri Square, Malleshwaram',
  },
  { venue_name: 'AMB Cinemas', city_name: 'Hyderabad', venue_address: 'Gachibowli' },
];
export const prices = { regular: 200, premium: 320, vip: 450 };
export const rows = Array.from('ABCDEFGH', (row_label, i) => ({
  row_label,
  seat_type: i < 4 ? 'regular' : i < 6 ? 'premium' : 'vip',
}));

// Each film has a dedicated screen. Show IDs remain stable when the date rolls over.
export function schedule(movie, now = Date.now()) {
  const day = Math.floor((now + 19800000) / 86400000);
  return venues.map((venue, v) => {
    const shows = [];
    for (let d = day; d < day + 4; d++) {
      for (const hour of [10, 14, 18, 22]) {
        const time = d * 86400000 + (hour - 5.5) * 3600000;
        if (time <= now) continue;
        shows.push({
          id: d * 10000 + movie.id * 1000 + v * 100 + hour,
          show_time: new Date(time).toISOString(),
          screen_name: 'Screen ' + movie.id,
          prices,
        });
      }
    }
    return { ...venue, shows };
  });
}

export function validateSelection(ids) {
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 10 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !Number.isSafeInteger(id) || id <= 0)
  ) {
    throw new AppError('Choose between 1 and 10 distinct seats.', 400);
  }
}

// Both storage engines call this under a row lock or a conditional write.
export function nextStatus(booking, action, now = Date.now()) {
  if (booking.status === 'pending' && Date.parse(booking.expires_at) <= now) return 'failed';
  if (action === 'expire') return booking.status;
  if (Date.parse(booking.show_time) <= now) throw new AppError('This show has started.', 409);
  if (action === 'cancel' && ['pending', 'confirmed'].includes(booking.status)) return 'cancelled';
  if (action === 'confirm' && booking.status === 'pending') return 'confirmed';
  throw new AppError('This booking is already ' + booking.status + '.', 409);
}
