import type { ResultResponse, ValidationIssue } from "./types.js";

/** Base class for every error thrown by this SDK. */
export class BflError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = new.target.name;
    }
}

/** Details of the HTTP request that failed. Never contains the API key. */
export interface BflRequestInfo {
    method: string;
    url: string;
}

/** The API answered with a non-2xx status code. */
export class BflApiError extends BflError {
    /** HTTP status code. */
    readonly status: number;
    /** Parsed response body (JSON) or raw text, if any. */
    readonly body: unknown;
    /** Method and URL of the failed request. */
    readonly request: BflRequestInfo;

    constructor(message: string, status: number, body: unknown, request: BflRequestInfo) {
        super(message);
        this.status = status;
        this.body = body;
        this.request = request;
    }
}

/** 401/403: the API key is missing, invalid or lacks access to the resource. */
export class BflAuthenticationError extends BflApiError {}

/** 402: the account has insufficient credits. */
export class BflInsufficientCreditsError extends BflApiError {}

/** 422 (or 400): the request body or parameters were rejected. */
export class BflValidationError extends BflApiError {
    /** Field-level validation issues returned by the API (`detail`). */
    readonly issues: ValidationIssue[];

    constructor(message: string, status: number, body: unknown, request: BflRequestInfo, issues: ValidationIssue[]) {
        super(message, status, body, request);
        this.issues = issues;
    }
}

/** 429: too many concurrent requests. */
export class BflRateLimitError extends BflApiError {
    /** Suggested wait time in milliseconds, derived from the `Retry-After` header. */
    readonly retryAfterMs: number | undefined;

    constructor(message: string, status: number, body: unknown, request: BflRequestInfo, retryAfterMs: number | undefined) {
        super(message, status, body, request);
        this.retryAfterMs = retryAfterMs;
    }
}

/** The request could not be sent or the connection failed (DNS, TLS, reset, ...). */
export class BflConnectionError extends BflError {
    readonly request: BflRequestInfo;

    constructor(message: string, request: BflRequestInfo, options?: { cause?: unknown }) {
        super(message, options);
        this.request = request;
    }
}

/** A request or a wait operation exceeded its time limit. */
export class BflTimeoutError extends BflError {}

/** A task finished without a result (`Error`, `Task not found`, `No Card Generated`). */
export class BflTaskError extends BflError {
    /** The last result response returned by the API. */
    readonly result: ResultResponse;

    constructor(message: string, result: ResultResponse) {
        super(message);
        this.result = result;
    }

    get taskId(): string {
        return this.result.id;
    }

    get status(): string {
        return this.result.status;
    }
}

/** The input (`Request Moderated`) or output (`Content Moderated`) was flagged by content moderation. */
export class BflModerationError extends BflTaskError {
    /** Moderation categories reported by the API, e.g. `["Violence"]`. */
    get reasons(): string[] {
        return moderationReasons(this.result);
    }
}

/** Extracts the moderation categories (`details["Moderation Reasons"]`) of a result. */
export function moderationReasons(result: ResultResponse): string[] {
    const reasons = result.details?.["Moderation Reasons"];
    return Array.isArray(reasons) ? reasons.filter((reason): reason is string => typeof reason === "string") : [];
}
