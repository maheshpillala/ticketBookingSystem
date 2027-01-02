import { randomUUID } from 'node:crypto';
import redis from '../config/redis.js';
import AppError from '../utils/AppError.js';

// Redis TIME gives every replica the same clock. One script removes expired
// entries, checks capacity and inserts without a check-then-act race.
const windowScript = `
local t=redis.call('TIME')
local now=t[1]*1000+math.floor(t[2]/1000)
local period=tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now-period)
local count=redis.call('ZCARD',KEYS[1])
local allowed=0
if count<tonumber(ARGV[2]) then
 redis.call('ZADD',KEYS[1],now,ARGV[3])
 redis.call('PEXPIRE',KEYS[1],period)
 count=count+1
 allowed=1
end
local first=redis.call('ZRANGE',KEYS[1],0,0,'WITHSCORES')
return {allowed,count,math.ceil((first[2]+period-now)/1000)}
`;
// A token bucket permits a short burst of bookings per user while keeping
// sustained writes bounded independently of the IP-level sliding window.
const bucket = `
local t=redis.call('TIME')
local now=t[1]*1000+math.floor(t[2]/1000)
local old=redis.call('HMGET',KEYS[1],'tokens','at')
local cap=tonumber(ARGV[2])
local rate=cap/tonumber(ARGV[1])
local tokens=math.min(cap,(tonumber(old[1]) or cap)+(now-(tonumber(old[2]) or now))*rate)
local allowed=0
if tokens>=1 then tokens=tokens-1 allowed=1 end
redis.call('HSET',KEYS[1],'tokens',tokens,'at',now)
redis.call('PEXPIRE',KEYS[1],ARGV[1])
return {allowed,cap-math.floor(tokens),math.ceil((1-tokens%1)/rate/1000)}
`;
function limiter(name, limit, seconds, user = false) {
  return async (req, res, next) => {
    if (req.path.startsWith('/health') || (name === 'booking' && req.method === 'GET'))
      return next();
    try {
      const [ok, count, reset] = await redis.eval(
        user ? bucket : windowScript,
        1,
        'rl:' + name + ':' + (user ? req.user.id : req.ip),
        seconds * 1000,
        limit,
        randomUUID(),
      );
      for (const prefix of ['RateLimit-', 'X-RateLimit-']) {
        res.set(prefix + 'Limit', String(limit));
        res.set(prefix + 'Remaining', String(limit - count));
        res.set(
          prefix + 'Reset',
          String(prefix.startsWith('X') ? Math.floor(Date.now() / 1000) + reset : reset),
        );
      }
      if (!ok)
        return res
          .set('Retry-After', String(reset))
          .status(429)
          .json({ status: 'fail', message: 'Too many requests. Try again shortly.' });
      next();
    } catch {
      next(new AppError('Rate limit service unavailable.', 503));
    }
  };
}
export const globalLimiter = limiter('global', 300, 900);
export const authLimiter = limiter('auth', 10, 900);
export const bookingLimiter = limiter('booking', 15, 60, true);
