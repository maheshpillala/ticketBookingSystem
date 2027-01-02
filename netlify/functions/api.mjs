import { getStore } from '@netlify/blobs';
import { handle } from '../../server/demo/api.js';

export default (request) => handle(request, getStore({ name: 'showtime-v1', consistency: 'strong' }));
export const config = {
  path: '/api/*',
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ['ip'] },
};
