import {
    BflApiError,
    BflAuthenticationError,
    BflConnectionError,
    BflInsufficientCreditsError,
    BflRateLimitError,
    BflTimeoutError,
    BflValidationError,
    type BflRequestInfo,
} from "./errors.js";
import type { ValidationIssue } from "./types.js";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Which failures a request may be retried on. */
export type RetryPolicy =
    /** Idempotent requests: retry on 429, 502, 503, 504 and connection errors. */
    | "idempotent"
    /** Non-idempotent requests (submitting a task): retry only on 429, which the API rejects before any work. */
    | "rate-limit-only"
    | "none";

export interface HttpRequest {
    method: "GET" | "POST";
    url: string;
    headers: Record<string, string>;
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs: number;
    retry: RetryPolicy;
    /**
     * Return the parsed body of a non-2xx response instead of throwing when this predicate
     * accepts it (used for `get_result`, which can answer 503 with a regular task body).
     */
    acceptErrorBody?: (status: number, body: unknown) => boolean;
}

export interface HttpResponse<T> {
    status: number;
    headers: Headers;
    body: T;
}

export interface HttpTransportOptions {
    fetch: FetchLike;
    maxRetries: number;
    retryBaseDelayMs: number;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const MAX_RETRY_DELAY_MS = 30_000;

export class HttpTransport {
    constructor(private readonly options: HttpTransportOptions) {}

    async request<T>(req: HttpRequest): Promise<HttpResponse<T>> {
        const info: BflRequestInfo = { method: req.method, url: req.url };
        let attempt = 0;

        for (;;) {
            let response: Response;
            try {
                response = await this.send(req, info);
            } catch (error) {
                if (error instanceof BflConnectionError && req.retry === "idempotent" && attempt < this.options.maxRetries) {
                    await sleep(this.backoff(attempt), req.signal);
                    attempt++;
                    continue;
                }
                throw error;
            }

            const body = await readBody(response);

            if (response.ok) {
                return { status: response.status, headers: response.headers, body: body as T };
            }

            if (req.acceptErrorBody?.(response.status, body)) {
                return { status: response.status, headers: response.headers, body: body as T };
            }

            const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
            if (this.shouldRetry(req.retry, response.status) && attempt < this.options.maxRetries) {
                await sleep(Math.min(retryAfterMs ?? this.backoff(attempt), MAX_RETRY_DELAY_MS), req.signal);
                attempt++;
                continue;
            }

            throw createApiError(response.status, body, info, retryAfterMs);
        }
    }

    /** Fetches a binary resource (no JSON handling). Retries like an idempotent request. */
    async fetchBinary(req: Omit<HttpRequest, "body" | "retry" | "acceptErrorBody">): Promise<{ data: Uint8Array; headers: Headers }> {
        const info: BflRequestInfo = { method: req.method, url: req.url };
        let attempt = 0;

        for (;;) {
            let response: Response;
            try {
                response = await this.send({ ...req, retry: "idempotent" }, info);
            } catch (error) {
                if (error instanceof BflConnectionError && attempt < this.options.maxRetries) {
                    await sleep(this.backoff(attempt), req.signal);
                    attempt++;
                    continue;
                }
                throw error;
            }

            if (response.ok) {
                return { data: new Uint8Array(await response.arrayBuffer()), headers: response.headers };
            }

            const body = await readBody(response);
            const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
            if (this.shouldRetry("idempotent", response.status) && attempt < this.options.maxRetries) {
                await sleep(Math.min(retryAfterMs ?? this.backoff(attempt), MAX_RETRY_DELAY_MS), req.signal);
                attempt++;
                continue;
            }
            throw createApiError(response.status, body, info, retryAfterMs);
        }
    }

    private shouldRetry(policy: RetryPolicy, status: number): boolean {
        if (policy === "none") return false;
        if (status === 429) return true;
        return policy === "idempotent" && RETRYABLE_STATUS.has(status);
    }

    private backoff(attempt: number): number {
        const base = this.options.retryBaseDelayMs * 2 ** attempt;
        const jitter = Math.random() * base * 0.25;
        return Math.min(base + jitter, MAX_RETRY_DELAY_MS);
    }

    private async send(req: HttpRequest, info: BflRequestInfo): Promise<Response> {
        if (req.signal?.aborted) throw req.signal.reason;
        const { signal, cleanup, timedOut } = combineSignals(req.signal, req.timeoutMs);
        const headers: Record<string, string> = { accept: "application/json", ...req.headers };
        let body: string | undefined;
        if (req.body !== undefined) {
            headers["content-type"] = "application/json";
            body = JSON.stringify(req.body);
        }

        try {
            return await this.options.fetch(req.url, { method: req.method, headers, body, signal });
        } catch (error) {
            if (req.signal?.aborted) throw req.signal.reason;
            if (timedOut()) throw new BflTimeoutError(`Request timed out after ${req.timeoutMs} ms: ${req.method} ${req.url}`);
            throw new BflConnectionError(`Request failed: ${req.method} ${req.url}: ${describe(error)}`, info, { cause: error });
        } finally {
            cleanup();
        }
    }
}

async function readBody(response: Response): Promise<unknown> {
    const text = await response.text();
    if (text === "") return null;
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return text;
    }
}

export function createApiError(status: number, body: unknown, request: BflRequestInfo, retryAfterMs?: number): BflApiError {
    const issues = extractIssues(body);
    const detail = issues.length > 0
        ? issues.map((issue) => `${issue.loc.join(".")}: ${issue.msg}`).join("; ")
        : extractMessage(body);
    const message = `BFL API request failed with status ${status} (${request.method} ${request.url})${detail ? `: ${detail}` : ""}`;

    if (status === 401 || status === 403) return new BflAuthenticationError(message, status, body, request);
    if (status === 402) return new BflInsufficientCreditsError(message, status, body, request);
    if (status === 429) return new BflRateLimitError(message, status, body, request, retryAfterMs);
    if (status === 422 || status === 400) return new BflValidationError(message, status, body, request, issues);
    return new BflApiError(message, status, body, request);
}

function extractIssues(body: unknown): ValidationIssue[] {
    if (!isRecord(body) || !Array.isArray(body.detail)) return [];
    return body.detail.filter((item): item is ValidationIssue =>
        isRecord(item) && Array.isArray(item.loc) && typeof item.msg === "string");
}

function extractMessage(body: unknown): string | undefined {
    if (typeof body === "string") return body.slice(0, 500);
    if (!isRecord(body)) return undefined;
    for (const key of ["detail", "message", "error"]) {
        const value = body[key];
        if (typeof value === "string") return value;
        if (isRecord(value) && typeof value.message === "string") return value.message;
    }
    if (isRecord(body.details) && typeof body.details.error === "string") return body.details.error;
    return undefined;
}

/** Parses a `Retry-After` header (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | undefined {
    if (value === null || value.trim() === "") return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(value);
    if (Number.isNaN(date)) return undefined;
    return Math.max(0, date - now);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(error: unknown): string {
    if (error instanceof Error) {
        const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
        return `${error.message}${cause}`;
    }
    return String(error);
}

/** Resolves after `ms` milliseconds, or rejects with the abort reason. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

function combineSignals(external: AbortSignal | undefined, timeoutMs: number) {
    const controller = new AbortController();
    let didTimeOut = false;
    const timer = setTimeout(() => {
        didTimeOut = true;
        controller.abort(new BflTimeoutError(`Request timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    const onAbort = () => controller.abort(external?.reason);
    external?.addEventListener("abort", onAbort, { once: true });

    return {
        signal: controller.signal,
        timedOut: () => didTimeOut,
        cleanup: () => {
            clearTimeout(timer);
            external?.removeEventListener("abort", onAbort);
        },
    };
}
