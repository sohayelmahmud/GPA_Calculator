// Object storage adapter for course materials (Notes/Slides/
// Resources). Primary provider is Backblaze B2 through its
// S3-compatible API, signed by hand with WebCrypto SigV4 — no
// aws4fetch / SDK dependency for three operations (PUT/GET/DELETE).
//
// The DB row records storage_provider + storage_key, never a
// provider URL, so a later move (R2/Cloudinary) is a new adapter
// here plus a provider value, with no frontend or schema change.
// All file bytes are served through our own API route; the bucket
// stays private and its keys live only in Worker secrets:
//   B2_KEY_ID, B2_APPLICATION_KEY   (secrets)
//   B2_BUCKET, B2_ENDPOINT, B2_REGION (vars)
import type { Env } from './types';

export type StorageConfig = {
    keyId: string;
    applicationKey: string;
    bucket: string;
    endpoint: string; // e.g. https://s3.us-east-005.backblazeb2.com
    region: string;   // e.g. us-east-005
};

/** Config from env, or null when B2 is not configured (uploads
 *  then answer 503 instead of failing obscurely; link-only
 *  resources and KV-cached reads still work). */
export function storageConfig(env: Env): StorageConfig | null {
    const { B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET, B2_ENDPOINT, B2_REGION } = env;
    if (!B2_KEY_ID || !B2_APPLICATION_KEY || !B2_BUCKET || !B2_ENDPOINT || !B2_REGION) {
        return null;
    }
    return {
        keyId: B2_KEY_ID,
        applicationKey: B2_APPLICATION_KEY,
        bucket: B2_BUCKET,
        endpoint: B2_ENDPOINT.replace(/\/+$/, ''),
        region: B2_REGION,
    };
}

// ─── SigV4 signing (pure helpers, unit-tested) ───────────────────

const encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)));
}

async function hmac(key: Uint8Array, data: string): Promise<Uint8Array> {
    const cryptoKey = await crypto.subtle.importKey(
        'raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data)));
}

/** RFC 3986 encoding SigV4 wants (encodeURIComponent leaves
 *  !'()* unescaped; S3 canonicalisation escapes them). */
export function uriEncode(value: string, encodeSlash = true): string {
    return encodeURIComponent(value)
        .replace(/[!''()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
        .replace(/%2F/g, encodeSlash ? '%2F' : '/');
}

export type SignInput = {
    method: string;
    url: string;
    /** Headers to sign, lower-case names. Must include host. */
    headers: Record<string, string>;
    /** Hex SHA-256 of the payload ('UNSIGNED-PAYLOAD' also works). */
    payloadHash: string;
    accessKey: string;
    secretKey: string;
    region: string;
    service: string;
    /** Signing instant; injectable for known-answer tests. */
    date: Date;
};

export type SignedRequest = {
    authorization: string;
    canonicalRequest: string;
    stringToSign: string;
    signature: string;
    amzDate: string;
    signedHeaders: string;
};

/** AWS Signature Version 4 header signing. Generic over service/
 *  region so the AWS documentation example is a known-answer test. */
export async function signSigV4(input: SignInput): Promise<SignedRequest> {
    const url = new URL(input.url);
    const amzDate = input.date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const dateStamp = amzDate.slice(0, 8);

    const headerNames = Object.keys(input.headers).map((h) => h.toLowerCase()).sort();
    const canonicalHeaders = headerNames
        .map((name) => `${name}:${String(input.headers[name]).trim().replace(/\s+/g, ' ')}\n`)
        .join('');
    const signedHeaders = headerNames.join(';');

    const canonicalUri = url.pathname.split('/').map((seg) => uriEncode(decodeURIComponent(seg))).join('/') || '/';
    const canonicalQuery = [...url.searchParams.entries()]
        .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${k}=${v}`)
        .join('&');

    const canonicalRequest = [
        input.method.toUpperCase(),
        canonicalUri,
        canonicalQuery,
        canonicalHeaders,
        signedHeaders,
        input.payloadHash,
    ].join('\n');

    const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        scope,
        await sha256Hex(canonicalRequest),
    ].join('\n');

    let key = await hmac(encoder.encode(`AWS4${input.secretKey}`), dateStamp);
    key = await hmac(key, input.region);
    key = await hmac(key, input.service);
    key = await hmac(key, 'aws4_request');
    const signature = bytesToHex(await hmac(key, stringToSign));

    return {
        authorization:
            `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, `
            + `SignedHeaders=${signedHeaders}, Signature=${signature}`,
        canonicalRequest,
        stringToSign,
        signature,
        amzDate,
        signedHeaders,
    };
}

// ─── B2 object operations ────────────────────────────────────────

/** Random, unguessable object key under a kind prefix:
 *  slides/<uuid>.pdf (or .ppt/.pptx for a retained original),
 *  notes/<uuid>.pdf, resources/<uuid>.pdf.
 *  The original filename is never part of the key. */
export function materialStorageKey(kind: string, ext = 'pdf'): string {
    return `${kind}/${crypto.randomUUID()}.${ext}`;
}

function objectUrl(config: StorageConfig, key: string): string {
    const path = key ? key.split('/').map((seg) => encodeURIComponent(seg)).join('/') : '';
    return `${config.endpoint}/${encodeURIComponent(config.bucket)}${path ? `/${path}` : ''}`;
}

async function signedFetch(
    config: StorageConfig,
    method: string,
    key: string,
    options: { body?: Uint8Array; contentType?: string; range?: string; query?: string } = {},
): Promise<Response> {
    const url = objectUrl(config, key) + (options.query ? `?${options.query}` : '');
    const payloadHash = options.body ? await sha256Hex(options.body) : await sha256Hex('');
    const date = new Date();
    const amzDate = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const headers: Record<string, string> = {
        host: new URL(url).host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
    };
    if (options.contentType) headers['content-type'] = options.contentType;
    const signed = await signSigV4({
        method, url, headers, payloadHash,
        accessKey: config.keyId, secretKey: config.applicationKey,
        region: config.region, service: 's3', date,
    });
    const fetchHeaders: Record<string, string> = {
        Authorization: signed.authorization,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
    };
    if (options.contentType) fetchHeaders['Content-Type'] = options.contentType;
    // Range is deliberately not signed: S3/B2 accept unsigned
    // extra headers, and the PDF viewer's range must pass through
    // exactly as sent.
    if (options.range) fetchHeaders.Range = options.range;
    return fetch(url, {
        method,
        headers: fetchHeaders,
        body: options.body as BodyInit | undefined,
    });
}

export class StorageError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

export async function putObject(
    config: StorageConfig, key: string, bytes: Uint8Array, contentType: string,
): Promise<void> {
    const res = await signedFetch(config, 'PUT', key, { body: bytes, contentType });
    if (!res.ok) throw new StorageError(`Storage upload failed (${res.status})`, res.status);
}

export async function getObject(
    config: StorageConfig, key: string, range?: string,
): Promise<Response> {
    return signedFetch(config, 'GET', key, { range });
}

export async function deleteObject(config: StorageConfig, key: string): Promise<void> {
    const res = await signedFetch(config, 'DELETE', key);
    // S3 DELETE is idempotent: 204 even when the key is gone.
    if (!res.ok && res.status !== 404) {
        throw new StorageError(`Storage delete failed (${res.status})`, res.status);
    }
}

export type StorageFolder = { name: string; count: number; bytes: number };
export type StorageListing = { files: number; bytes: number; folders: StorageFolder[];
    originals: { count: number; bytes: number }; pdfs: { count: number; bytes: number } };

/** Actual bucket listing (S3 ListObjectsV2, paginated), grouped
 *  by top-level folder/prefix — slides/, notes/, resources/,
 *  papers/. This is the real file count and size in B2, unlike
 *  DB size_bytes which only tracks the served PDF. */
export async function listObjects(config: StorageConfig): Promise<StorageListing> {
    const byFolder = new Map<string, StorageFolder>();
    let files = 0; let bytes = 0; let token = '';
    const originals = { count: 0, bytes: 0 }; const pdfs = { count: 0, bytes: 0 };
    for (let page = 0; page < 100; page += 1) {
        const params = new URLSearchParams({ 'list-type': '2', 'max-keys': '1000' });
        if (token) params.set('continuation-token', token);
        const res = await signedFetch(config, 'GET', '', { query: params.toString() });
        if (!res.ok) throw new StorageError(`Storage list failed (${res.status})`, res.status);
        const xml = await res.text();
        for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
            const key = m[1].match(/<Key>([^<]*)<\/Key>/)?.[1] ?? '';
            const size = Number(m[1].match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0);
            if (!key || key.endsWith('/')) continue;
            const name = key.includes('/') ? key.split('/')[0] : '(root)';
            const folder = byFolder.get(name) ?? { name, count: 0, bytes: 0 };
            folder.count += 1; folder.bytes += size; byFolder.set(name, folder);
            files += 1; bytes += size;
            // Originals are the duplicate PPT/PPTX kept beside the
            // converted PDF; PDFs are the unique served files.
            if (/\.pptx?$/i.test(key)) { originals.count += 1; originals.bytes += size; }
            else if (/\.pdf$/i.test(key)) { pdfs.count += 1; pdfs.bytes += size; }
        }
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
        token = xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1] ?? '';
        if (!token) break;
    }
    const order = ['slides', 'notes', 'resources', 'papers'];
    const folders = [...byFolder.values()].sort((a, b) =>
        (order.indexOf(a.name) + 99 * (order.indexOf(a.name) < 0 ? 1 : 0))
        - (order.indexOf(b.name) + 99 * (order.indexOf(b.name) < 0 ? 1 : 0))
        || a.name.localeCompare(b.name));
    return { files, bytes, folders, originals, pdfs };
}
