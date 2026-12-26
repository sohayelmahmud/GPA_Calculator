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
    // Backblaze B2 (course materials + new past papers): key id + application key
    // are Worker secrets; bucket/endpoint/region are vars. All
    // optional so a Worker without them still serves link-only
    // materials and KV-cached files (uploads answer 503).
    B2_KEY_ID?: string;
    B2_APPLICATION_KEY?: string;
    B2_BUCKET?: string;
    B2_ENDPOINT?: string;
    B2_REGION?: string;
    // PPT/PPTX -> PDF conversion providers (Slides only), Worker
    // secrets set by the owner; routing CloudConvert ->
    // ConvertAPI -> iLovePDF by default, owner-configurable.
    CLOUDCONVERT_API_KEY?: string;
    CONVERTAPI_TOKEN?: string;
    ILOVEPDF_PUBLIC_KEY?: string;
    ILOVEPDF_SECRET_KEY?: string;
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