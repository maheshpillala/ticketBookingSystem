import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  MapPin,
  ChevronDown,
  Ticket,
  UserRound,
  Search,
  X,
  ArrowLeft,
  ArrowRight,
  Clock3,
  Check,
  CheckCircle2,
  Timer,
  Armchair,
  CalendarDays,
  Bookmark,
  Film,
  LogOut,
  SlidersHorizontal,
} from 'lucide-react';
import '@fontsource-variable/manrope';
import '@fontsource-variable/space-grotesk';
import { api, guest, session, save } from './api';
import './style.css';

const format = (value, opts) =>
  new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...opts });
const day = (t) => format(t, { day: 'numeric', month: 'short', weekday: 'short' });
const time = (t) => format(t, { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
const length = (m) => Math.floor(m.duration_minutes / 60) + 'h ' + (m.duration_minutes % 60) + 'm';
const rupees = (n) => '₹' + Number(n).toLocaleString('en-IN');
const poster = (m) => Number(m?.poster_url?.split('#')[1] || 0);
const seatLabel = (row, s) => row + s.seat_number;
const savedKey = 'showtime-watchlist';

function Poster({ movie }) {
  return (
    <div className="poster" style={{ '--pos': poster(movie) * 25 + '%' }} aria-hidden="true" />
  );
}
function Modal({ children, close, label }) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal">
        <button aria-label="Close" className="icon close" onClick={close}>
          <X />
        </button>
        {children}
      </div>
    </dialog>
  );
}
function Auth({ mode, setMode, submit, busy }) {
  const signup = mode === 'register';
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(Object.fromEntries(new FormData(e.target)));
      }}
    >
      <h2>{signup ? 'Create account' : 'Sign in'}</h2>
      <p>Use test details for this demo. You can also book as a guest.</p>
      {signup && (
        <label>
          Name
          <input name="name" autoComplete="name" minLength={2} maxLength={100} required />
        </label>
      )}
      <label>
        Email
        <input type="email" name="email" autoComplete="email" required />
      </label>
      <label>
        Password
        <input
          type="password"
          name="password"
          autoComplete={signup ? 'new-password' : 'current-password'}
          minLength={8}
          maxLength={72}
          required
        />
      </label>
      {signup && (
        <small>Use at least 8 characters, including uppercase, lowercase and a number.</small>
      )}
      <button className="primary full" disabled={busy}>
        {signup ? 'Create account' : 'Sign in'}
      </button>
      <button
        type="button"
        className="link full"
        onClick={() => setMode(signup ? 'login' : 'register')}
      >
        {signup ? 'Already registered? Sign in' : 'New here? Create an account'}
      </button>
    </form>
  );
}

function Times({ movie, city, choose }) {
  const [data, setData] = useState(),
    [date, setDate] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    api('movies/' + movie.id + '/shows')
      .then(setData)
      .catch((e) => setError(e.message));
  }, [movie]);
  const venues = data?.venues.filter((v) => v.city_name === city) || [];
  const dates = [...new Set(venues.flatMap((v) => v.shows.map((s) => day(s.show_time))))];
  const active = date || dates[0];
  return (
    <>
      <div className="filmInfo">
        <Poster movie={movie} />
        <div>
          <h2>{movie.title}</h2>
          <p>
            {movie.language} · {movie.genre} · {length(movie)}
          </p>
          <span className="rating">{movie.rating}</span>
        </div>
      </div>
      <p>{movie.description}</p>
      {!data ? (
        <p role="status">{error || 'Finding showtimes…'}</p>
      ) : !dates.length ? (
        <p>No upcoming shows in {city}. Try another city.</p>
      ) : (
        <>
          <h3>Choose a date</h3>
          <div className="days">
            {dates.map((d) => (
              <button key={d} className={d === active ? 'chosen' : ''} onClick={() => setDate(d)}>
                {d}
              </button>
            ))}
          </div>
          {venues.map((v) => (
            <section key={v.venue_name} className="venue">
              <h3>
                <MapPin size={17} />
                {v.venue_name}, {city}
              </h3>
              <p>From {rupees(v.shows[0].prices.regular)} · All times IST</p>
              <div className="times">
                {v.shows
                  .filter((s) => day(s.show_time) === active)
                  .map((s) => (
                    <button
                      key={s.id}
                      disabled={s.available_seats === 0}
                      onClick={() =>
                        choose({
                          ...s,
                          city_name: city,
                          venue_name: v.venue_name,
                          movie_title: movie.title,
                        })
                      }
                    >
                      {time(s.show_time)}
                    </button>
                  ))}
              </div>
            </section>
          ))}
        </>
      )}
    </>
  );
}

function SeatPicker({ show, back, hold, busy, transport, notify }) {
  const [map, setMap] = useState(),
    [selected, setSelected] = useState([]),
    [error, setError] = useState('');
  useEffect(() => {
    let closed = false,
      socket,
      seq = 0;
    async function refresh() {
      const n = ++seq;
      try {
        const { seat_map } = await api('shows/' + show.id + '/seats');
        if (closed || n !== seq) return;
        setError('');
        setMap(seat_map);
        const seats = Object.values(seat_map).flat();
        setSelected((prev) =>
          prev.filter((s) =>
            seats.some((t) => t.show_seat_id === s.show_seat_id && t.status === 'available'),
          ),
        );
      } catch (e) {
        if (!closed) setError(e.message);
      }
    }
    refresh();
    const timer = setInterval(
      () => {
        if (!document.hidden) refresh();
      },
      transport === 'poll' ? 8000 : 20000,
    );
    if (transport !== 'poll')
      import('socket.io-client').then(({ io }) => {
        if (closed) return;
        socket = io({ transports: ['websocket'] });
        socket.on('connect', () => socket.emit('join-show', { showId: show.id }));
        socket.on('seat-update', refresh);
      });
    return () => {
      closed = true;
      clearInterval(timer);
      socket?.disconnect();
    };
  }, [show, transport]);
  function toggle(s, label) {
    if (selected.some((x) => x.label === label))
      setSelected(selected.filter((x) => x.label !== label));
    else if (selected.length < 10) setSelected([...selected, { ...s, label }]);
    else notify('You can select up to 10 seats.');
  }
  const total = selected.reduce((sum, s) => sum + Number(show.prices[s.seat_type]), 0);
  return (
    <div className="inner">
      <button className="link" onClick={back}>
        <ArrowLeft /> Showtimes
      </button>
      <h1>{show.movie_title}</h1>
      <p>
        {show.venue_name}, {show.city_name} · {day(show.show_time)} · {time(show.show_time)} IST
      </p>
      <div className="booking">
        <section className="auditorium">
          <div className="legend">
            <span>
              <i />
              Available
            </span>
            <span>
              <i className="selected" />
              Selected
            </span>
            <span>
              <i className="taken" />
              Unavailable
            </span>
          </div>
          <div className="screen">SCREEN</div>
          {error && <p role="alert">{error}</p>}
          {!map && !error && <p role="status">Loading seats…</p>}
          {map && (
            <div className="seatScroll">
              {Object.entries(map).map(([r, seats], idx) => {
                const tier = seats[0].seat_type;
                return (
                  <React.Fragment key={r}>
                    {(!idx || Object.values(map)[idx - 1][0].seat_type !== tier) && (
                      <small className="tier">
                        {tier === 'vip' ? 'VIP' : tier} · {rupees(show.prices[tier])}
                      </small>
                    )}
                    <div className="row">
                      <b>{r}</b>
                      {seats.map((s, i) => {
                        const label = seatLabel(r, s),
                          on = selected.some((x) => x.label === label);
                        return (
                          <button
                            key={label}
                            className={
                              'seat ' +
                              (on ? 'selected ' : '') +
                              (i === Math.floor(seats.length / 2) ? 'aisle' : '')
                            }
                            disabled={s.status !== 'available' || busy}
                            aria-label={'Seat ' + label}
                            aria-pressed={on}
                            title={label + ' · ' + tier}
                            onClick={() => toggle(s, label)}
                          >
                            {s.seat_number}
                          </button>
                        );
                      })}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </section>
        <aside>
          <h2>Your seats</h2>
          <p>{show.screen_name}</p>
          <div className="picks">
            {selected.length
              ? selected.map((s) => (
                  <button key={s.label} onClick={() => toggle(s, s.label)}>
                    {s.label}
                    <X size={13} />
                  </button>
                ))
              : 'Select seats on the map'}
          </div>
          <div className="sum">
            Total <strong>{rupees(total)}</strong>
          </div>
          <button
            disabled={!selected.length || busy || !!error}
            className="primary full"
            onClick={() => hold(selected)}
          >
            Continue <ArrowRight />
          </button>
          <small>
            {session()
              ? 'Seats are held for up to five minutes.'
              : 'Continue as a guest or sign in above.'}
          </small>
        </aside>
      </div>
    </div>
  );
}
function Details({ ticket: t }) {
  return (
    <>
      <h2>{t.movie_title}</h2>
      <p>
        {t.venue_name}, {t.city_name} · {t.screen_name}
      </p>
      <p>
        <CalendarDays />
        {day(t.show_time)} · {time(t.show_time)} IST
      </p>
      <p>
        <Armchair />
        {t.seats.map((s) => s.label).join(', ')}
      </p>
      <div className="sum">
        Total <strong>{rupees(t.total_amount)}</strong>
      </div>
    </>
  );
}
function Review({ ticket, submit, cancel, busy, expire }) {
  const [now, setNow] = useState(Date.now());
  const seconds = Math.max(0, Math.ceil((Date.parse(ticket.expires_at) - now) / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!seconds && !busy) expire();
  }, [seconds, busy]);
  return (
    <section className="receipt">
      <div className="timer">
        <Timer /> Seat hold · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </div>
      <Details ticket={ticket} />
      <p>Demo payment only. No money will be charged.</p>
      <button className="primary full" onClick={submit} disabled={busy || !seconds}>
        Confirm booking <Check />
      </button>
      <button className="link full" onClick={cancel} disabled={busy}>
        Release seats
      </button>
    </section>
  );
}
function App() {
  const [movies, setMovies] = useState([]),
    [cities, setCities] = useState([]),
    [transport, setTransport] = useState();
  const [city, setCity] = useState(localStorage.getItem('city') || 'Mumbai');
  const [query, setQuery] = useState(''),
    [language, setLanguage] = useState('All languages');
  const [watch, setWatch] = useState(JSON.parse(localStorage.getItem(savedKey) || '[]'));
  const [page, setPage] = useState('home'),
    [movie, setMovie] = useState(),
    [show, setShow] = useState();
  const [modal, setModal] = useState(''),
    [user, setUser] = useState(session()?.user);
  const [ticket, setTicket] = useState(),
    [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false),
    [message, notify] = useState(''),
    [fatal, setFatal] = useState('');
  const [nextCursor, setNextCursor] = useState(null);
  const [cancelId, setCancelId] = useState();
  useEffect(() => {
    if (message.includes('watchlist')) notify('');
  }, [page, modal]);
  useEffect(() => {
    Promise.all([api('movies'), api('cities')])
      .then(([data, locations]) => {
        if (!data.movies.length) throw Error('No films are scheduled. Run the demo seed first.');
        setMovies(data.movies.sort((a, b) => poster(a) - poster(b)));
        setTransport(data.transport);
        setCities(locations.cities);
      })
      .catch((e) => setFatal(e.message));
    const expired = () => {
      setUser(null);
      setPage('home');
      setModal('login');
    };
    window.addEventListener('sessionexpired', expired);
    return () => window.removeEventListener('sessionexpired', expired);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  useEffect(() => {
    if (message) {
      const id = setTimeout(() => notify(''), 4800);
      return () => clearTimeout(id);
    }
  }, [message]);
  const go = (p) => {
    setModal('');
    setPage(p);
    setQuery('');
    setLanguage('All languages');
  };
  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    notify('');
    try {
      await fn();
    } catch (e) {
      notify(e.message);
    } finally {
      setBusy(false);
    }
  };
  function login(data) {
    save({ accessToken: data.accessToken, user: data.user });
    setUser(data.user);
    setModal('');
  }
  async function list() {
    const data = session() ? await api('bookings/my-bookings?limit=10') : { bookings: [] };
    setHistory(data.bookings);
    setNextCursor(data.pagination?.nextCursor);
    go('history');
  }
  // Ask the backend for its opaque continuation token. New bookings inserted
  // at the top do not shift the next page of an existing history.
  async function older() {
    const data = await api(
      'bookings/my-bookings?limit=10&cursor=' + encodeURIComponent(nextCursor),
    );
    setHistory((items) => [...items, ...data.bookings]);
    setNextCursor(data.pagination?.nextCursor);
  }
  async function hold(seats) {
    if (!session()) login(await guest());
    const { booking } = await api('bookings/lock-seats', {
      show_id: show.id,
      show_seat_ids: seats.map((s) => s.show_seat_id),
    });
    setTicket({ ...show, ...booking, seats });
    go('review');
  }
  async function confirm() {
    const result = await api('bookings/confirm', {
      booking_id: ticket.id,
      payment_method: 'demo',
      idempotency_key: ticket.id,
    });
    if (result.booking.status !== 'confirmed') throw Error('Could not confirm. Check My tickets.');
    setTicket({ ...ticket, status: 'confirmed' });
    go('success');
  }
  async function cancel(id) {
    await api('bookings/cancel/' + id, {});
    setModal('');
    notify('Seats released.');
    if (page === 'review' && show) go('seats');
    else await list();
  }
  function chooseMovie(m) {
    setMovie(m);
    setModal('times');
  }
  function toggleWatch(m) {
    const next = watch.includes(m.title) ? watch.filter((x) => x !== m.title) : [...watch, m.title];
    setWatch(next);
    localStorage.setItem(savedKey, JSON.stringify(next));
    notify(next.includes(m.title) ? 'Added to watchlist' : 'Removed from watchlist');
  }
  const featured = movies.find((m) => m.title === 'Beyond Orbit') || movies[0];
  const filtered = movies.filter(
    (m) =>
      (page !== 'watch' || watch.includes(m.title)) &&
      (language === 'All languages' || m.language === language) &&
      (m.title + ' ' + m.genre + ' ' + m.language)
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const close = () => {
    if (!busy) {
      setModal('');
      notify('');
    }
  };
  const browsing = ['home', 'watch'].includes(page);
  return (
    <>
      <header>
        <nav>
          <button className="brand" onClick={() => go('home')}>
            <img src="/ticket.svg" alt="" />
            showtime
          </button>
          <button
            className={'navItem ' + (page === 'home' ? 'active' : '')}
            onClick={() => go('home')}
          >
            Movies
          </button>
          <button
            className={'navItem ' + (page === 'watch' ? 'active' : '')}
            onClick={() => go('watch')}
          >
            Watchlist
          </button>
          <div className="spacer" />
          <label className="city">
            <MapPin />
            {city}
            <ChevronDown />
            <select
              aria-label="City"
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                localStorage.setItem('city', e.target.value);
                go('home');
              }}
            >
              {cities.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
          </label>
          <button aria-label="My tickets" onClick={() => run(list)} className="my">
            <Ticket />
            <span>My tickets</span>
          </button>
          <button className="signin" onClick={() => setModal(user ? 'account' : 'login')}>
            <UserRound />
            {user ? user.name.split(' ')[0].slice(0, 10) : 'Sign in'}
          </button>
        </nav>
      </header>
      <main aria-busy={busy}>
        {fatal ? (
          <div className="empty">
            {fatal}
            <button className="link" onClick={() => location.reload()}>
              Retry
            </button>
          </div>
        ) : !featured ? (
          <p className="empty" role="status">
            Loading films…
          </p>
        ) : browsing ? (
          <>
            {page === 'home' && (
              <section className="hero">
                <div className="heroArt" />
                <div className="heroCopy">
                  <div className="eyebrow">
                    <span /> FEATURED FILM
                  </div>
                  <h1>{featured.title}</h1>
                  <div className="meta">
                    <span className="rating">{featured.rating}</span>
                    {featured.genre}
                    <i />
                    {featured.language}
                    <i />
                    <Clock3 />
                    {length(featured)}
                  </div>
                  <p>{featured.description}</p>
                  <div className="actions">
                    <button className="primary" onClick={() => chooseMovie(featured)}>
                      <Ticket />
                      Book tickets
                    </button>
                    <button
                      className="icon save"
                      aria-label="Save featured film"
                      aria-pressed={watch.includes(featured.title)}
                      onClick={() => toggleWatch(featured)}
                    >
                      <Bookmark />
                    </button>
                  </div>
                </div>
              </section>
            )}
            <section className="catalog">
              <div className="tools">
                <h2>{page === 'home' ? 'Now showing' : 'My watchlist'}</h2>
                <label className="search">
                  <Search />
                  <input
                    type="search"
                    aria-label="Search movies"
                    placeholder="Search movies"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <label className="filter">
                  <SlidersHorizontal />
                  {language}
                  <ChevronDown />
                  <select
                    aria-label="Language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                  >
                    {['All languages', ...new Set(movies.map((m) => m.language))].map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid">
                {filtered.map((m) => (
                  <article key={m.id}>
                    <button className="card" onClick={() => chooseMovie(m)}>
                      <Poster movie={m} />
                      <strong>{m.title}</strong>
                      <span>
                        {m.genre} · {m.language}
                      </span>
                    </button>
                    <button
                      className="icon bookmark"
                      aria-label={'Save ' + m.title}
                      aria-pressed={watch.includes(m.title)}
                      onClick={() => toggleWatch(m)}
                    >
                      <Bookmark />
                    </button>
                  </article>
                ))}
              </div>
              {!filtered.length && (
                <div className="empty">
                  {page === 'watch' && !watch.length
                    ? 'Save a film using its bookmark to find it here.'
                    : 'No movies match your search.'}
                  <button className="link" onClick={() => go('home')}>
                    Show all movies
                  </button>
                </div>
              )}
            </section>
          </>
        ) : page === 'seats' ? (
          <SeatPicker
            {...{ show, busy, transport, notify }}
            hold={(s) => run(() => hold(s))}
            back={() => {
              go('home');
              chooseMovie(movie);
            }}
          />
        ) : page === 'review' ? (
          <Review
            ticket={ticket}
            busy={busy}
            submit={() => run(confirm)}
            cancel={() => run(() => cancel(ticket.id))}
            expire={() => {
              go('home');
              notify('Your hold expired. Choose seats again.');
            }}
          />
        ) : page === 'success' ? (
          <section className="receipt">
            <div className="timer">
              <CheckCircle2 /> Booking confirmed
            </div>
            <Details ticket={ticket} />
            <small>DEMO TICKET · {ticket.id.slice(0, 8).toUpperCase()}</small>
            <button className="primary full" onClick={() => run(list)}>
              My tickets <ArrowRight />
            </button>
            <button className="link full" onClick={() => go('home')}>
              Browse movies
            </button>
          </section>
        ) : (
          <section className="inner history">
            <h1>My tickets</h1>
            {!history.length && (
              <div className="empty">
                <Film />
                No tickets yet.
                <button className="link" onClick={() => go('home')}>
                  Browse movies
                </button>
                {!user && (
                  <button className="link" onClick={() => setModal('login')}>
                    Sign in to find tickets
                  </button>
                )}
              </div>
            )}
            {history.map((t) => {
              const state =
                t.status === 'failed' ||
                (t.status === 'pending' && Date.parse(t.expires_at) <= Date.now())
                  ? 'expired'
                  : t.status;
              return (
                <section key={t.id} className="stub">
                  <div className={'state ' + state}>
                    {state} · {t.id.slice(0, 8).toUpperCase()}
                  </div>
                  <Details ticket={t} />
                  {state === 'pending' && (
                    <button
                      className="primary"
                      onClick={() => {
                        setTicket(t);
                        setShow(null);
                        go('review');
                      }}
                    >
                      Resume checkout
                    </button>
                  )}
                  {['confirmed', 'pending'].includes(state) &&
                    Date.parse(t.show_time) > Date.now() && (
                      <button
                        className="link"
                        onClick={() => {
                          setCancelId(t.id);
                          setModal('cancel');
                        }}
                      >
                        {state === 'pending' ? 'Release seats' : 'Cancel booking'}
                      </button>
                    )}
                </section>
              );
            })}
            {nextCursor && (
              <button className="primary" disabled={busy} onClick={() => run(older)}>
                Load older tickets
              </button>
            )}
          </section>
        )}
      </main>
      <footer>
        <span>Showtime · Demo cinema</span>
        <span>Fictional films · No real charges</span>
      </footer>
      {modal ? (
        <Modal close={close} label={modal}>
          {modal === 'times' ? (
            <Times
              {...{ movie, city }}
              choose={(s) => {
                setShow(s);
                go('seats');
              }}
            />
          ) : modal === 'account' ? (
            <>
              <h2>{user.name}</h2>
              <p>
                Signing out ends your session. Guest tickets can only be accessed during this
                session.
              </p>
              <button
                className="link"
                onClick={() => {
                  save(null);
                  setUser(null);
                  go('home');
                }}
              >
                <LogOut />
                Sign out
              </button>
            </>
          ) : modal === 'cancel' ? (
            <>
              <h2>Release these seats?</h2>
              <p>This cancels the booking and makes the seats available again.</p>
              <button
                disabled={busy}
                className="primary full"
                onClick={() => run(() => cancel(cancelId))}
              >
                Yes, cancel booking
              </button>
              <button className="link full" onClick={close}>
                Keep booking
              </button>
            </>
          ) : (
            <Auth
              mode={modal}
              setMode={setModal}
              busy={busy}
              submit={(data) =>
                run(async () => {
                  login(await api('auth/' + modal, data));
                  if (page === 'history') await list();
                })
              }
            />
          )}
          {message && <p role="alert">{message}</p>}
        </Modal>
      ) : (
        message && (
          <div className="toast" role="status">
            {message}
          </div>
        )
      )}
    </>
  );
}
createRoot(document.getElementById('root')).render(<App />);
