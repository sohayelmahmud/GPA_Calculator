export type Env = {
    gpa_db: D1Database;
    PAPERS?: KVNamespace;
    ADMIN_EMAILS?: string;
    ASSETS: Fetcher;
    BREVO_API_KEY?: string;
    BREVO_SENDER_EMAIL: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    FORMSPREE_URL?: string;
    TURNSTILE_SECRET_KEY?: string;
    MAINTENANCE_MODE?: string;
};

export type UserRow = {
    id: string;
    name: string;
    roll: string | null;
    email: string | null;
    program: string | null;
    semester: number | null;
    section: string | null;
};

export type Variables = {
    user: UserRow & { hasPassword: boolean };
};

export type AppContext = {
    Bindings: Env;
    Variables: Variables;
};