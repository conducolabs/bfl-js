import { BflError } from "./errors.js";
import { isRecord } from "./http.js";
import type { ResultResponse } from "./types.js";

/** Name of the header in which BFL echoes the `webhook_secret` of the request. */
export const WEBHOOK_SECRET_HEADER = "x-webhook-secret";

/** Header collections accepted by the webhook helpers (Fetch `Headers`, Node.js `IncomingHttpHeaders`, plain objects). */
export type HeadersLike =
    | { get(name: string): string | null }
    | Record<string, string | string[] | undefined>;

/**
 * Checks that a webhook request carries the expected secret in the `X-Webhook-Secret` header.
 * The comparison runs in constant time. Returns `false` if the header is missing.
 *
 * ```ts
 * if (!verifyWebhookSecret(req.headers, process.env.BFL_WEBHOOK_SECRET!)) {
 *     return res.status(401).end();
 * }
 * ```
 */
export function verifyWebhookSecret(headers: HeadersLike, expectedSecret: string): boolean {
    if (typeof expectedSecret !== "string" || expectedSecret === "") {
        throw new BflError("The expected webhook secret must be a non-empty string.");
    }
    const received = readHeader(headers, WEBHOOK_SECRET_HEADER);
    if (received === undefined) return false;
    return timingSafeEqual(received, expectedSecret);
}

/**
 * Parses and validates the body of a webhook call. Webhook payloads have the same shape as
 * `get_result` responses (`status` is `Ready` on success).
 */
export function parseWebhookPayload(body: string | Uint8Array | Record<string, unknown>): ResultResponse {
    let value: unknown = body;
    if (typeof body === "string" || body instanceof Uint8Array) {
        const text = typeof body === "string" ? body : new TextDecoder().decode(body);
        try {
            value = JSON.parse(text) as unknown;
        } catch {
            throw new BflError("Invalid webhook payload: body is not valid JSON.");
        }
    }
    if (!isRecord(value) || typeof value.id !== "string" || typeof value.status !== "string") {
        throw new BflError("Invalid webhook payload: `id` and `status` are required.");
    }
    return value as unknown as ResultResponse;
}

function readHeader(headers: HeadersLike, name: string): string | undefined {
    if (typeof (headers as { get?: unknown }).get === "function") {
        const value = (headers as { get(name: string): string | null }).get(name);
        return value ?? undefined;
    }
    for (const [key, value] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
        if (key.toLowerCase() !== name) continue;
        if (Array.isArray(value)) return value[0];
        return value;
    }
    return undefined;
}

/** Constant-time string comparison that does not depend on Node.js built-ins. */
function timingSafeEqual(a: string, b: string): boolean {
    const encoder = new TextEncoder();
    const left = encoder.encode(a);
    const right = encoder.encode(b);
    const length = Math.max(left.length, right.length);
    let diff = left.length ^ right.length;
    for (let i = 0; i < length; i++) {
        diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
    }
    return diff === 0;
}
