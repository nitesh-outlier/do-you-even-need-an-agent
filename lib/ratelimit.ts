// Two limits protect the API key:
//  - per visitor (IP): RATE_LIMIT_PER_HOUR checks per rolling hour (default 10)
//  - site-wide:        DAILY_LIMIT checks per day across everyone (default 300)
//
// Uses Upstash Redis when its env vars are set (shared across all serverless
// instances). Without them it falls back to in-memory counters, which only
// apply per instance: better than nothing, but set up Redis in production.
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const PER_HOUR = positiveInt(process.env.RATE_LIMIT_PER_HOUR, 10);
const PER_DAY = positiveInt(process.env.DAILY_LIMIT, 300);

function positiveInt(v: string | undefined, fallback: number) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export type LimitStore = "redis" | "memory" | "memory-fallback";
export type LimitResult = { store: LimitStore } & (
  | { ok: true }
  | { ok: false; scope: "visitor" | "site"; retryAfterSec: number }
);

// --- Redis (preferred) -------------------------------------------------------

const redisUrl = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
const redis = redisUrl && redisToken ? new Redis({ url: redisUrl, token: redisToken }) : null;

// Created at module scope so the ephemeral cache survives while the function is warm.
const visitorLimiter = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(PER_HOUR, "1 h"),
      prefix: "dyena:visitor",
      ephemeralCache: new Map(),
    })
  : null;
const siteLimiter = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.fixedWindow(PER_DAY, "1 d"),
      prefix: "dyena:site",
    })
  : null;

// --- In-memory fallback ------------------------------------------------------

const memVisitors = new Map<string, number[]>();
let memDay = { start: Date.now(), count: 0 };
const HOUR = 3_600_000;
const DAY = 86_400_000;

function memoryLimit(ip: string, store: LimitStore = "memory"): LimitResult {
  const now = Date.now();

  const hits = (memVisitors.get(ip) ?? []).filter((t) => now - t < HOUR);
  if (hits.length >= PER_HOUR) {
    memVisitors.set(ip, hits);
    return { store, ok: false, scope: "visitor", retryAfterSec: Math.ceil((hits[0] + HOUR - now) / 1000) };
  }

  if (now - memDay.start >= DAY) memDay = { start: now, count: 0 };
  if (memDay.count >= PER_DAY) {
    return { store, ok: false, scope: "site", retryAfterSec: Math.ceil((memDay.start + DAY - now) / 1000) };
  }

  hits.push(now);
  memVisitors.set(ip, hits);
  memDay.count++;
  if (memVisitors.size > 10_000) memVisitors.clear(); // keep memory bounded
  return { store, ok: true };
}

// --- Public ------------------------------------------------------------------

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

export async function checkLimit(ip: string): Promise<LimitResult> {
  if (!visitorLimiter || !siteLimiter) return memoryLimit(ip);

  try {
    const visitor = await visitorLimiter.limit(ip);
    if (!visitor.success) {
      return { store: "redis", ok: false, scope: "visitor", retryAfterSec: secondsUntil(visitor.reset) };
    }
    const site = await siteLimiter.limit("all");
    if (!site.success) {
      return { store: "redis", ok: false, scope: "site", retryAfterSec: secondsUntil(site.reset) };
    }
    return { store: "redis", ok: true };
  } catch (err) {
    // Redis unreachable: don't take the site down, use the per-instance limiter.
    console.error("Rate limit store error, using in-memory fallback", err);
    return memoryLimit(ip, "memory-fallback");
  }
}

function secondsUntil(resetMs: number) {
  return Math.max(1, Math.ceil((resetMs - Date.now()) / 1000));
}
