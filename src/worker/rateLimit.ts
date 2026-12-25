// Round 4 abuse brakes (report/02 "Missing rate limits and caps").
//
// Fixed-window counters in isolate memory: no D1 write per request
// (a D1-backed limiter would add the write amplification Round 4 is
// removing), and proportionate to a small campus app. This is a
// brake on runaway clients / casual abuse, not a security boundary:
// counters reset when the isolate recycles and each isolate counts
// separately. The durable bounds are the row caps at create time
// (tasks/tags/CR) and the existing atomic D1 throttles for login/OTP.
//
// Limits are deliberately loose. A whole campus can share one NAT
// address, so IP-keyed limits only guard the unauthenticated
// surfaces; anything signed-in keys on the account instead.

type Bucket = { count: number; windowStart: number; windowMs: number };
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5000;

export type RateVerdict = { ok: boolean; retryAfterSec: number };

/** Claim one slot in `key`'s fixed window. Pure apart from the
 *  module map; `now` is injectable for tests. */
export function claimRateLimit(
    key: string, limit: number, windowMs: number, now: number = Date.now(),
): RateVerdict {
    const bucket = buckets.get(key);
    if (!bucket || now - bucket.windowStart >= windowMs) {
        if (!bucket && buckets.size >= MAX_BUCKETS) {
            // Bound memory: drop every bucket expired under ITS OWN
            // window. (Old purge used the current call's window for
            // all buckets, so a 1-minute rule purged live 24-hour
            // counters and reset those limits.) Live buckets stay,
            // so a flood of distinct keys cannot reset the counters
            // that are actively limiting someone; if the map is
            // still full of live buckets the new key goes untracked
            // (this is a brake, not a security boundary) rather
            // than evicting a live counter.
            for (const [k, b] of buckets) {
                if (now - b.windowStart >= b.windowMs) buckets.delete(k);
            }
            if (buckets.size >= MAX_BUCKETS) return { ok: true, retryAfterSec: 0 };
        }
        // Synchronous claim+increment: atomic within the isolate
        // (no await between check and increment), so parallel
        // requests in one isolate cannot slip past together.
        buckets.set(key, { count: 1, windowStart: now, windowMs });
        return { ok: true, retryAfterSec: 0 };
    }
    if (bucket.count >= limit) {
        return {
            ok: false,
            retryAfterSec: Math.max(1, Math.ceil((bucket.windowStart + windowMs - now) / 1000)),
        };
    }
    bucket.count += 1;
    return { ok: true, retryAfterSec: 0 };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// Public reads anyone may hit signed-out (schedule is NOT here: it
// merges the signed-in student's routine overrides, so it stays
// private and uncached). Signed-in readers key on their account;
// guests share their IP bucket, hence the loose limit.
const PUBLIC_READS = new Set([
    '/api/preset-courses',
    '/api/studenthub/availability',
    '/api/studenthub/exams',
    '/api/studenthub/papers',
    '/api/materials',
]);
const isPublicRead = (path: string) =>
    PUBLIC_READS.has(path) || /^\/api\/studenthub\/papers\/\d+\/file$/.test(path)
    || /^\/api\/materials\/\d+\/file$/.test(path);

function clientIp(c: any): string {
    return c.req.header('CF-Connecting-IP') || 'unknown';
}

/**
 * /api limiter. Runs after requireAuth, so `user` is set for
 * signed-in and internal-MCP requests (MCP tool calls count toward
 * the token owner's write budget here and toward the per-token
 * budget at /mcp). Login/OTP keep their own atomic D1 throttles
 * and are not double-counted.
 */
export const apiRateLimit = async (c: any, next: any) => {
    const { method, path } = c.req;
    const userId = c.get('user')?.id as string | undefined;
    let rule: { key: string; limit: number; windowMs: number } | null = null;

    if (method === 'POST' && /^\/api\/studenthub\/papers\/\d+\/report$/.test(path)) {
        // Unauthenticated row insert: tightest IP limit. The handler
        // also dedupes identical reports, so rows stay bounded even
        // across isolates.
        rule = { key: `report:${clientIp(c)}`, limit: 10, windowMs: HOUR };
    } else if (method === 'POST' && path === '/api/materials') {
        // Owner upload (up to 10 MB a try), same brake shape as
        // CR apply: bounds rejected-and-retry loops without
        // getting in the way of a batch of slides.
        rule = { key: `material-upload:${userId ?? clientIp(c)}`, limit: 60, windowMs: HOUR };
    } else if (method === 'POST' && path === '/api/contact') {
        rule = { key: `contact:${clientIp(c)}`, limit: 10, windowMs: HOUR };
    } else if (method === 'POST' && path === '/api/studenthub/cr/apply') {
        // Screenshot uploads (up to 6 MB a try). A pending duplicate
        // is already a 409; this bounds rejected-and-retry loops.
        rule = { key: `cr-apply:${userId ?? clientIp(c)}`, limit: 5, windowMs: 24 * HOUR };
    } else if (method === 'GET' && isPublicRead(path)) {
        rule = {
            key: `public:${userId ?? clientIp(c)}`,
            limit: 240, windowMs: MINUTE,
        };
    } else if (method !== 'GET' && userId) {
        // Signed-in writes (tasks, tags, CR, GPA, plans, saves…).
        // 120/min is far above a student tapping; a longer offline
        // queue replay gets 429, which the client keeps queued and
        // retries (useData/studentHubApi), so nothing is lost.
        rule = { key: `write:${userId}`, limit: 120, windowMs: MINUTE };
    }

    if (rule) {
        const verdict = claimRateLimit(rule.key, rule.limit, rule.windowMs);
        if (!verdict.ok) {
            c.header('Retry-After', String(verdict.retryAfterSec));
            return c.json(
                { error: 'Too many requests. Please wait a bit and try again.' },
                429,
            );
        }
    }
    await next();
};

/** /mcp limiter: per token when one is presented (keyed on a
 *  suffix, never logged), per IP for tokenless probing. */
export const mcpRateLimit = async (c: any, next: any) => {
    if (c.req.method === 'POST') {
        const authorization = c.req.header('Authorization') ?? '';
        const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
        const verdict = token
            ? claimRateLimit(`mcp:${token.slice(-24)}`, 120, MINUTE)
            : claimRateLimit(`mcp-ip:${clientIp(c)}`, 60, MINUTE);
        if (!verdict.ok) {
            c.header('Retry-After', String(verdict.retryAfterSec));
            return c.json({
                jsonrpc: '2.0', id: null,
                error: { code: -32029, message: 'Too many requests. Please wait a bit and try again.' },
            }, 429);
        }
    }
    await next();
};
