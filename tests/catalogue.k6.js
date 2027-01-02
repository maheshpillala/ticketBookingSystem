import http from 'k6/http';
import { check, sleep } from 'k6';
// Target only the test Compose network. Pace below the shared IP limit.
export const options = {
  vus: 5,
  iterations: 60,
  thresholds: { checks: ['rate==1'], http_req_duration: ['p(95)<1500'] },
};
export default function () {
  const res = http.get('http://nginx/api/v1/movies');
  check(res, {
    'catalogue available': (r) => r.status === 200 && r.json('data.movies').length >= 5,
  });
  sleep(0.35);
}
