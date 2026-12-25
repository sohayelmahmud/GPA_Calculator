import { bodyLimit } from 'hono/body-limit';

// Route-specific body limits. The old global 256 KB cap rejected
// legitimate payloads before their handlers ran: CR apply accepts
// 1-3 screenshots of up to 2 MB each, guest sync up to 2,000 marks
// / 200 courses, and a study plan up to 500 topics. Each cap below
// matches that feature's own domain limits plus envelope overhead;
// everything else stays at 256 KB.
const KB = 1024;
const BODY_LIMITS: Array<{ method: string; path: RegExp; maxSize: number }> = [
    // Owner paper upload: files up to 10 MB each (papers.ts).
    { method: 'POST', path: /^\/api\/admin\/papers\/upload$/, maxSize: 12 * 1024 * KB },
    // Owner material upload: one PDF up to 10 MB (materials.ts).
    { method: 'POST', path: /^\/api\/materials$/, maxSize: 12 * 1024 * KB },
    // CR verification: 3 screenshots x 2 MB + multipart overhead.
    { method: 'POST', path: /^\/api\/studenthub\/cr\/apply$/, maxSize: 7 * 1024 * KB },
    // Guest sync: 20 semesters / 200 courses / 2,000 marks.
    { method: 'POST', path: /^\/api\/sync-guest$/, maxSize: 2 * 1024 * KB },
    // Study plan upsert: 500 topics with 200-char titles.
    { method: 'PUT', path: /^\/api\/studenthub\/study-plans\/[^/]+$/, maxSize: 1024 * KB },
];

export function bodyLimitFor(method: string, path: string): number {
    const match = BODY_LIMITS.find((entry) => entry.method === method && entry.path.test(path));
    return match?.maxSize ?? 256 * KB;
}

const limited = (maxSize: number) => bodyLimit({
    maxSize,
    onError: (c) => c.json({ error: 'That upload is too large.' }, 413),
});

/** Body-limit middleware for /api/* (route-specific caps above). */
export const apiBodyLimit = async (c: any, next: any) =>
    limited(bodyLimitFor(c.req.method, c.req.path))(c, next);

/** MCP plan upserts carry the same 500-topic payload as REST. */
export const mcpBodyLimit = limited(1024 * KB);
