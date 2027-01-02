export const session = () => JSON.parse(localStorage.getItem('showtime-session') || 'null');
export function save(user) {
  if (user) localStorage.setItem('showtime-session', JSON.stringify(user));
  else localStorage.removeItem('showtime-session');
}
export async function api(path, body) {
  const token = session()?.accessToken;
  const response = await fetch('/api/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(18000),
    cache: 'no-store',
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.data) {
    if (response.status === 401 && !path.startsWith('auth/')) {
      save(null);
      window.dispatchEvent(new Event('sessionexpired'));
    }
    throw new Error(
      result?.errors?.[0]?.message ||
        result?.message ||
        (response.status === 429
          ? 'Too many requests. Please wait a minute.'
          : 'Could not reach the cinema. Please try again.'),
    );
  }
  return result.data;
}
export function guest() {
  return api('auth/register', {
    name: 'Guest',
    email: crypto.randomUUID() + '@example.com',
    password: crypto.randomUUID() + 'Ab2!',
  });
}
