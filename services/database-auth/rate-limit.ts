interface BucketEntry {
  timestamps: number[];
}

const MAX_BUCKETS = 10_000;
const buckets = new Map<string, BucketEntry>();
let lastSweep = Date.now();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim().slice(0, 64);
  }
  return (request.headers.get("x-real-ip") ?? "local").trim().slice(0, 64);
}

export function checkRateLimit(
  request: Request,
  action: string,
  maxRequests: number,
  windowMs: number,
  subjectKey?: string
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();

  if (now - lastSweep > 60_000 || buckets.size > MAX_BUCKETS) {
    lastSweep = now;
    for (const [k, v] of buckets.entries()) {
      if (
        v.timestamps.length === 0 ||
        now - v.timestamps[v.timestamps.length - 1] > 600_000
      ) {
        buckets.delete(k);
      }
    }
    // Hard cap against spoofed IP header floods
    while (buckets.size > MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (!oldestKey) break;
      buckets.delete(oldestKey);
    }
  }

  const key = `${action}:${subjectKey ?? getClientIp(request)}`;
  const cutoff = now - windowMs;
  const entry = buckets.get(key) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

  if (entry.timestamps.length >= maxRequests) {
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, entry);
    return { allowed: false, retryAfterSec };
  }

  entry.timestamps.push(now);
  buckets.set(key, entry);
  return { allowed: true, retryAfterSec: 0 };
}
