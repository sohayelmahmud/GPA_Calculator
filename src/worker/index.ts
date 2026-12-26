import { Hono } from 'hono';
import { apiBodyLimit, mcpBodyLimit } from './bodyLimits.ts';
import { apiRateLimit, mcpRateLimit } from './rateLimit.ts';
import { runRetentionCleanup } from './retention.ts';
import type { AppContext } from './types';
import { requireAuth } from './middleware/auth';
import { authRoutes } from './routes/auth';
import { academicRoutes } from './routes/academic';
import { presetCourseRoutes } from './routes/presetCourses';
import { routineRoutes } from './routes/routines';
import { examRoutes } from './routes/exams';
import { paperRoutes } from './routes/papers';
import { materialRoutes } from './routes/materials';
import { ownerRoutes } from './routes/owner';
import { taskRoutes } from './routes/tasks';
import { crRoutes } from './routes/cr';
import { studyPlanRoutes } from './routes/studyPlans';
import { mcpRoutes, setMcpDispatcher } from './routes/mcp';
import { OG_IMAGE_BASE64 } from './ogImage';

const app = new Hono<AppContext>();

// Link-preview banner. Public and identical for everyone, so it
// can cache hard; crawlers fetch it without cookies.
app.get('/og-image.png', (c) => {
    const bytes = Uint8Array.from(atob(OG_IMAGE_BASE64), (ch) => ch.charCodeAt(0));
    return c.body(bytes, 200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400',
    });
});

app.onError((error, c) => {
    console.error('Unhandled error:', error);
    const message = error instanceof Error ? error.message : '';
    if (/constraint|unique/i.test(message)) {
        return c.json({ error: 'That record already exists.' }, 409);
    }
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
});

const securityHeaders = async (c: any, next: any) => {
    await next();
    // Private by default: everything is no-store unless the handler
    // explicitly marked a GET response public (preset courses,
    // availability, exams, paper list/file — data identical for
    // every student). The old blanket no-store silently overrode
    // those public headers. A Set-Cookie (e.g. an expired session
    // being cleared on a public route) always wins back no-store,
    // so a shared cache can never store a personalised response.
    // Schedule stays private: it merges the student's own routine
    // overrides, so its handler never sets a public header.
    const cacheControl = c.res.headers.get('Cache-Control') ?? '';
    const publicGet = c.req.method === 'GET'
        && /(^|,)\s*public\b/.test(cacheControl)
        && !c.res.headers.get('Set-Cookie');
    if (!publicGet) c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'same-origin');
};
app.use('/api/*', securityHeaders);
app.use('/mcp', securityHeaders);

app.use('/api/*', apiBodyLimit);
app.use('/mcp', mcpBodyLimit);
app.use('/api/*', async (c, next) => {
    if (c.env.MAINTENANCE_MODE === '1') return c.json({ error: 'StudentHub is under maintenance.' }, 503);
    await next();
});
// Unknown /api routes are JSON 404, signed in or not. This must
// run before requireAuth (which would answer 401 for a route that
// does not exist) and consult the route table at request time,
// when every route below is registered. The app.all('/api/*')
// at the bottom stays as the signed-in backstop.
const routeMatches = (pattern: string, path: string): boolean => {
    if (pattern === path) return true;
    const source = pattern.split('/').map((segment) => {
        if (!segment.startsWith(':')) {
            return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
        const constrained = segment.match(/^:\w+\{(.+)\}$/);
        return constrained ? `(${constrained[1]})` : '[^/]+';
    }).join('/');
    return new RegExp(`^${source}$`).test(path);
};
app.use('/api/*', async (c, next) => {
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
    const known = app.routes.some((route) =>
        route.path.startsWith('/api/')
        && !route.path.includes('*')
        && (route.method === method || route.method === 'ALL')
        && routeMatches(route.path, c.req.path));
    if (!known) return c.json({ error: 'Not found' }, 404);
    await next();
});
app.use('/api/*', requireAuth);
// Owner-mismatch guard for queued/offline replay: a client replaying
// work queued under account A while signed in as account B (shared
// phone, cross-tab switch, stale cache) sends the queue owner's id
// in X-StudentHub-Owner-Id. If it does not match the session user,
// the write is rejected 409 owner_mismatch and nothing is applied
// under the wrong account; the client keeps the op quarantined for
// its owner. Requests without the header are unaffected.
app.use('/api/*', async (c, next) => {
    const ownerId = c.req.header('X-StudentHub-Owner-Id');
    const userId = (c.get('user') as any)?.id as string | undefined;
    if (ownerId && c.req.method !== 'GET' && userId && ownerId !== userId) {
        return c.json({
            error: 'This change belongs to another account and was not applied.',
            code: 'owner_mismatch',
        }, 409);
    }
    await next();
});
// After auth so signed-in limits key on the account, not the
// shared campus IP (see rateLimit.ts).
app.use('/api/*', apiRateLimit);
app.use('/mcp', mcpRateLimit);

// Mount modular routes
app.route('/', authRoutes);
app.route('/', academicRoutes);
app.route('/', presetCourseRoutes);
app.route('/', routineRoutes);
app.route('/', examRoutes);
app.route('/', paperRoutes);
app.route('/', materialRoutes);
app.route('/', ownerRoutes);
app.route('/', taskRoutes);
app.route('/', crRoutes);
app.route('/', studyPlanRoutes);
app.route('/', mcpRoutes);
// MCP tools dispatch through this same app (scope-gated in auth).
setMcpDispatcher(async (request, env) => app.request(request, undefined, env));

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// Serve Vite SPA Static Assets for everything else
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

// Daily retention cleanup (Cron Trigger in wrangler.jsonc).
// Attached to the Hono app so the default export is one Worker
// handler with fetch + scheduled, and tests can still app.request.
const scheduled = async (_event: ScheduledEvent, env: AppContext['Bindings'], ctx: ExecutionContext) => {
    ctx.waitUntil(
        runRetentionCleanup(env)
            .then((counts) => console.log('retention cleanup', counts))
            .catch((error) => console.error('retention cleanup failed', error)),
    );
};
export default Object.assign(app, { scheduled });