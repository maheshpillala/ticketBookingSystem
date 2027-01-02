import Redis from 'ioredis';
import dotenv from 'dotenv';

dotenv.config();

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

/**
 * Main Redis client for caching and general use
 */
const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: 3,
  retryStrategy(times) {
    const delay = Math.min(times * 200, 5000); // Exponential backoff, max 5s
    console.warn(`🔄 Redis reconnecting... attempt ${times}, delay ${delay}ms`);
    return delay;
  },
  lazyConnect: false,
});

redis.on('connect', () => {
  console.log('✅ Redis connected');
});

redis.on('error', (err) => {
  console.error('❌ Redis error:', err.message);
});

redis.on('close', () => {
  console.warn('⚠️  Redis connection closed');
});

/**
 * Redis connection config for BullMQ (requires separate connection)
 * BullMQ needs its own connection, not a shared one
 */
export const redisConnection = {
  username: decodeURIComponent(new URL(redisUrl).username) || undefined,
  password: decodeURIComponent(new URL(redisUrl).password) || undefined,
  tls: redisUrl.startsWith('rediss:') ? {} : undefined,
  db: Number(new URL(redisUrl).pathname.slice(1)) || 0,
  host: new URL(redisUrl).hostname || 'localhost',
  port: parseInt(new URL(redisUrl).port) || 6379,
  maxRetriesPerRequest: null, // Required by BullMQ
};

/**
 * Test Redis connection
 * @returns {Promise<boolean>}
 */
export const testRedisConnection = async () => {
  try {
    const pong = await redis.ping();
    console.log('✅ Redis ping:', pong);
    return true;
  } catch (err) {
    console.error('❌ Redis connection failed:', err.message);
    return false;
  }
};

export default redis;
