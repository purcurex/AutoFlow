import type { OnApplicationShutdown } from '@nestjs/common'
import type { ThrottlerStorage } from '@nestjs/throttler'

interface Bucket { hits: number[]; blockedUntil: number; expiresAt: number }

/** Process-local sliding windows, isolated by the guard's route/client key and throttle name. */
export class IsolatedThrottlerStorage implements ThrottlerStorage, OnApplicationShutdown {
  private readonly buckets = new Map<string, Bucket>()
  private nextSweep = 0

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string) {
    const now = Date.now()
    // Lazy expiration avoids per-hit timers and cross-key timer cancellation.
    if (now >= this.nextSweep) {
      for (const [id, bucket] of this.buckets) {
        if (bucket.expiresAt <= now && bucket.blockedUntil <= now) this.buckets.delete(id)
      }
      this.nextSweep = now + 60000
    }
    const id = JSON.stringify([key, throttlerName])
    let bucket = this.buckets.get(id)
    if (!bucket) { bucket = { hits: [], blockedUntil: 0, expiresAt: now }; this.buckets.set(id, bucket) }
    if (bucket.blockedUntil && bucket.blockedUntil <= now) {
      bucket.hits = []
      bucket.blockedUntil = 0
    }
    bucket.hits = bucket.hits.filter(expiresAt => expiresAt > now)
    if (!bucket.blockedUntil) {
      bucket.hits.push(now + ttl)
      bucket.expiresAt = now + ttl
      if (bucket.hits.length > limit) bucket.blockedUntil = now + blockDuration
    }
    return {
      totalHits: bucket.hits.length,
      timeToExpire: Math.max(0, Math.ceil(((bucket.hits[0] ?? now) - now) / 1000)),
      isBlocked: bucket.blockedUntil > now,
      timeToBlockExpire: Math.max(0, Math.ceil((bucket.blockedUntil - now) / 1000)),
    }
  }

  onApplicationShutdown() { this.buckets.clear() }
}
