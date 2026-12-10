import { cacheKeys, getCache } from './cache';
import { ApiError } from './http';

export interface RateLimitOptions {
  /** Logical bucket, e.g. "auth:login" or "submit". */
  bucket: string;
  /** Stable identity - user id when authenticated, otherwise client IP. */
  identity: string;
  limit: number;
  windowSeconds: number;
  message?: string;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  count: number;
}

/**
 * Fixed-window counter. Backed by the shared cache driver, so it becomes a
 * cluster-wide limit as soon as REDIS_URL is configured.
 */
export async function checkRateLimit(options: RateLimitOptions): Promise<RateLimitResult> {
  // An unlimited bucket is never counted, so it costs nothing per request.
  if (!Number.isFinite(options.limit)) {
    return { allowed: true, remaining: Number.POSITIVE_INFINITY, count: 0 };
  }

  const cache = getCache();
  const key = cacheKeys.rateLimit(options.bucket, options.identity);
  const count = await cache.incr(key, options.windowSeconds);
  return {
    allowed: count <= options.limit,
    remaining: Math.max(0, options.limit - count),
    count,
  };
}

/** Same as checkRateLimit but throws the standard 429 error. */
export async function enforceRateLimit(options: RateLimitOptions): Promise<void> {
  const result = await checkRateLimit(options);
  if (!result.allowed) {
    throw ApiError.rateLimited(
      options.message ?? 'Too many requests. Please wait a moment and try again.',
    );
  }
}

/**
 * Limits tuned for the endpoints that matter most.
 *
 * Sign-in and registration are unlimited. Both are keyed by IP, and a whole
 * venue (a class, an office, an event) signs up and signs in at once from behind
 * one NAT address, so any per-IP cap locks real players out. The trade-off is
 * that nothing slows down password guessing or scripted account creation; set a
 * finite limit here to bring that protection back. The previous values were
 * 10 sign-ins per minute and 30 registrations per 10 minutes.
 */
export const RATE_LIMITS = {
  login: { limit: Number.POSITIVE_INFINITY, windowSeconds: 60 },
  register: { limit: Number.POSITIVE_INFINITY, windowSeconds: 600 },
  join: { limit: 20, windowSeconds: 60 },
  submit: { limit: 30, windowSeconds: 60 },
  upload: { limit: 20, windowSeconds: 300 },
  write: { limit: 120, windowSeconds: 60 },
} as const;
