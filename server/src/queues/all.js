import { bookingQueue } from './bookingQueue.js';
import { reportQueue } from './reportQueue.js';
import { cleanupQueue } from './cleanupQueue.js';
export const allQueues = [bookingQueue, reportQueue, cleanupQueue];
