import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppContext } from './types';
import { requireAuth } from './middleware/auth';
import { authRoutes } from './routes/auth';
import { academicRoutes } from './routes/academic';
import { presetCourseRoutes } from './routes/presetCourses';
import { routineRoutes } from './routes/routines';
import { examRoutes } from './routes/exams';
import { paperRoutes } from './routes/papers';
import { taskRoutes } from './routes/tasks';
import { crRoutes } from './routes/cr';

const app = new Hono<AppContext>();

app.onError((error, c) => {
    console.error('Unhandled error:', error);
    const message = error instanceof Error ? error.message : '';
    if (/constraint|unique/i.test(message)) {
        return c.json({ error: 'That record already exists.' }, 409);
    }
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
});

app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'same-origin');
});

// Auth middleware for protected /api/* routes
app.use('/api/admin/papers/upload', bodyLimit({ maxSize: 12 * 1024 * 1024 }));
app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/admin/papers/upload') return next();
    return bodyLimit({ maxSize: 256 * 1024 })(c, next);
});
app.use('/api/*', requireAuth);

// Mount modular routes
app.route('/', authRoutes);
app.route('/', academicRoutes);
app.route('/', presetCourseRoutes);
app.route('/', routineRoutes);
app.route('/', examRoutes);
app.route('/', paperRoutes);
app.route('/', taskRoutes);
app.route('/', crRoutes);

// Serve Vite SPA Static Assets for everything else
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;