import { BflError, BflModerationError, BflTaskError, BflTimeoutError, moderationReasons } from "./errors.js";
import { HttpTransport, isRecord, sleep, type FetchLike, type RetryPolicy } from "./http.js";
import { isModelId, type ModelId, type ModelInput } from "./models.js";
import type {
    BflRegion,
    CreditsResponse,
    DeleteFinetuneResponse,
    DownloadedFile,
    FinetuneDetailsResponse,
    FinetuneListResponse,
    ReadyResult,
    RequestOptions,
    ResultResponse,
    SubmitResponse,
    TaskReference,
    TaskStatus,
    WaitOptions,
} from "./types.js";
import { VERSION } from "./version.js";

/** Base URLs of the API regions. */
export const REGION_BASE_URLS: Readonly<Record<BflRegion, string>> = {
    global: "https://api.bfl.ai",
    eu: "https://api.eu.bfl.ai",
    us: "https://api.us.bfl.ai",
};

/** Statuses of a task that is still running. */
export const PENDING_STATUSES: readonly TaskStatus[] = ["Pending", "Reasoning", "Generating"];
/** Statuses caused by content moderation. */
export const MODERATED_STATUSES: readonly TaskStatus[] = ["Request Moderated", "Content Moderated"];
/** Statuses of a task that ended without a result. */
export const FAILED_STATUSES: readonly TaskStatus[] = ["Error", "Task not found", "No Card Generated"];

const KNOWN_STATUSES = new Set<string>([...PENDING_STATUSES, ...MODERATED_STATUSES, ...FAILED_STATUSES, "Ready"]);

export interface BflClientOptions {
    /** API key from https://dashboard.bfl.ai. Defaults to the `BFL_API_KEY` environment variable. */
    apiKey?: string;
    /** API region. Default: `global` (automatic failover across clusters). */
    region?: BflRegion;
    /** Custom base URL, e.g. for a proxy. Takes precedence over `region`. */
    baseUrl?: string;
    /** Default timeout per HTTP request in milliseconds. Default: 60 000. */
    timeoutMs?: number;
    /** How often a failed request is retried (rate limits, transient errors). Default: 2. */
    maxRetries?: number;
    /** Base delay of the exponential backoff in milliseconds. Default: 500. */
    retryBaseDelayMs?: number;
    /** Custom fetch implementation. Default: the global `fetch`. */
    fetch?: FetchLike;
    /**
     * Additional hosts that may receive the API key when following a `polling_url`.
     * `bfl.ai`, its subdomains and the host of the base URL are always trusted.
     */
    trustedHosts?: string[];
    /** Extra headers sent with every API request. */
    headers?: Record<string, string>;
}

export interface GenerateOptions extends WaitOptions {
    /** Timeout of the submit request in milliseconds. */
    requestTimeoutMs?: number;
    /** Called once the task has been submitted. */
    onSubmitted?: (task: SubmitResponse) => void;
}

export interface DownloadOptions extends RequestOptions {}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_WAIT_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_MAX_POLL_INTERVAL_MS = 5_000;
const DEFAULT_NOT_FOUND_GRACE_MS = 15_000;
const CUSTOM_ENDPOINT_PATTERN = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/i;

/**
 * Client for the Black Forest Labs API.
 *
 * ```ts
 * const client = new BflClient({ apiKey: process.env.BFL_API_KEY });
 * const result = await client.generate("flux-2-pro", { prompt: "A lighthouse at dusk" });
 * const file = await client.download(result);
 * ```
 */
export class BflClient {
    /** Base URL used for API requests, without trailing slash. */
    readonly baseUrl: string;
    /** Manage finetunes (LoRAs) of your account. */
    readonly finetunes: FinetunesApi;

    readonly #apiKey: string;
    readonly #transport: HttpTransport;
    readonly #timeoutMs: number;
    readonly #trustedHosts: Set<string>;
    readonly #headers: Record<string, string>;

    constructor(options: BflClientOptions = {}) {
        const apiKey = options.apiKey ?? readEnv("BFL_API_KEY");
        if (typeof apiKey !== "string" || apiKey.trim() === "") {
            throw new BflError("An API key is required. Pass `apiKey` or set the BFL_API_KEY environment variable.");
        }
        this.#apiKey = apiKey.trim();

        if (options.region !== undefined && !Object.prototype.hasOwnProperty.call(REGION_BASE_URLS, options.region)) {
            throw new BflError(`Unknown region "${String(options.region)}". Use one of: ${Object.keys(REGION_BASE_URLS).join(", ")}.`);
        }
        this.baseUrl = normalizeBaseUrl(options.baseUrl ?? REGION_BASE_URLS[options.region ?? "global"]);

        const fetchImpl = options.fetch ?? globalThis.fetch?.bind(globalThis);
        if (typeof fetchImpl !== "function") {
            throw new BflError("No fetch implementation available. Use Node.js 20+ or pass `fetch`.");
        }

        this.#timeoutMs = positive(options.timeoutMs, "timeoutMs") ?? DEFAULT_TIMEOUT_MS;
        this.#trustedHosts = new Set((options.trustedHosts ?? []).map((host) => host.toLowerCase()));
        this.#headers = { ...options.headers };
        this.#transport = new HttpTransport({
            fetch: fetchImpl,
            maxRetries: nonNegative(options.maxRetries, "maxRetries") ?? 2,
            retryBaseDelayMs: nonNegative(options.retryBaseDelayMs, "retryBaseDelayMs") ?? 500,
        });
        this.finetunes = new FinetunesApi(this);
    }

    /**
     * Submits a generation task and returns immediately with the task id and `polling_url`
     * (or, if `webhook_url` was set, with the webhook confirmation).
     */
    async submit<M extends ModelId>(model: M, input: ModelInput<M>, options: RequestOptions = {}): Promise<SubmitResponse> {
        if (!isModelId(model)) {
            throw new BflError(`Unknown model "${String(model)}". Use submitCustom() for endpoints that are not part of this SDK yet.`);
        }
        return this.submitCustom(model, input as Record<string, unknown>, options);
    }

    /**
     * Submits a task to an endpoint that is not (yet) known to this SDK, e.g. a model released
     * after this version. `endpoint` is the path below `/v1/`, such as `flux-2-pro`.
     */
    async submitCustom(endpoint: string, input: Record<string, unknown>, options: RequestOptions = {}): Promise<SubmitResponse> {
        if (typeof endpoint !== "string" || !CUSTOM_ENDPOINT_PATTERN.test(endpoint) || endpoint.split("/").includes("..")) {
            throw new BflError(`Invalid endpoint "${String(endpoint)}".`);
        }
        if (!isRecord(input)) {
            throw new BflError("The request input must be an object.");
        }
        const body = await this.#api<SubmitResponse>("POST", `/v1/${endpoint}`, { body: input, retry: "rate-limit-only", ...options });
        if (!isRecord(body) || typeof body.id !== "string") {
            throw new BflError(`Unexpected response from /v1/${endpoint}: missing task id.`);
        }
        return body;
    }

    /**
     * Fetches the current state of a task. Pass the submit response to follow its `polling_url`
     * (required by the global and regional endpoints), or a task id.
     */
    async getResult(task: TaskReference, options: RequestOptions = {}): Promise<ResultResponse> {
        const { id, pollingUrl } = resolveTask(task);
        const url = pollingUrl ? this.#checkPollingUrl(pollingUrl) : `${this.baseUrl}/v1/get_result?id=${encodeURIComponent(id)}`;

        const response = await this.#transport.request<unknown>({
            method: "GET",
            url,
            headers: this.#authHeaders(),
            signal: options.signal,
            timeoutMs: options.timeoutMs ?? this.#timeoutMs,
            retry: "idempotent",
            // A failed task can be reported with a non-2xx status and a regular task body.
            acceptErrorBody: (_status, body) => isResultResponse(body),
        });

        if (!isResultResponse(response.body)) {
            throw new BflError(`Unexpected response from get_result for task ${id}.`);
        }
        return response.body;
    }

    /**
     * Polls a task until it is `Ready` and returns the result.
     *
     * @throws {BflModerationError} if the input or output was moderated.
     * @throws {BflTaskError} if the task failed or does not exist.
     * @throws {BflTimeoutError} if the task did not finish within `timeoutMs`.
     */
    async waitForResult(task: TaskReference, options: WaitOptions = {}): Promise<ReadyResult> {
        const timeoutMs = positive(options.timeoutMs, "timeoutMs") ?? DEFAULT_WAIT_TIMEOUT_MS;
        const maxInterval = positive(options.maxPollIntervalMs, "maxPollIntervalMs") ?? DEFAULT_MAX_POLL_INTERVAL_MS;
        let interval = Math.min(nonNegative(options.pollIntervalMs, "pollIntervalMs") ?? DEFAULT_POLL_INTERVAL_MS, maxInterval);
        const notFoundGraceMs = nonNegative(options.notFoundGraceMs, "notFoundGraceMs") ?? DEFAULT_NOT_FOUND_GRACE_MS;
        const startedAt = Date.now();
        const deadline = startedAt + timeoutMs;
        const { id } = resolveTask(task);

        for (;;) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
                throw new BflTimeoutError(`Task ${id} did not finish within ${timeoutMs} ms.`);
            }

            const result = await this.getResult(task, { signal: options.signal, timeoutMs: Math.min(this.#timeoutMs, remaining) });
            const notVisibleYet = result.status === "Task not found" && Date.now() - startedAt < notFoundGraceMs;
            if (!notVisibleYet) options.onProgress?.(result);

            if (result.status === "Ready") {
                return { ...result, status: "Ready", result: result.result ?? {} };
            }
            if (MODERATED_STATUSES.includes(result.status)) {
                const reasons = moderationReasons(result);
                throw new BflModerationError(
                    `Task ${result.id} was blocked by content moderation (${result.status})${reasons.length ? `: ${reasons.join(", ")}` : ""}.`,
                    result,
                );
            }
            if (FAILED_STATUSES.includes(result.status) && !notVisibleYet) {
                throw new BflTaskError(`Task ${result.id} ended with status "${result.status}"${describeDetails(result)}.`, result);
            }

            await sleep(Math.min(interval, Math.max(0, deadline - Date.now())), options.signal);
            interval = Math.min(Math.max(interval * 1.5, 1), maxInterval);
        }
    }

    /** Submits a task and waits for its result. Use `submit()` together with webhooks for production workloads. */
    async generate<M extends ModelId>(model: M, input: ModelInput<M>, options: GenerateOptions = {}): Promise<ReadyResult> {
        const webhookUrl = isRecord(input) ? (input as Record<string, unknown>).webhook_url : undefined;
        if (typeof webhookUrl === "string" && webhookUrl !== "") {
            throw new BflError("generate() polls for the result and cannot be combined with webhook_url. Use submit() instead.");
        }
        const task = await this.submit(model, input, { signal: options.signal, timeoutMs: options.requestTimeoutMs });
        options.onSubmitted?.(task);
        return this.waitForResult(task, options);
    }

    /**
     * Downloads a result file. Pass the URL (`result.sample`) or a ready result.
     * The API key is never sent to delivery URLs. Delivery URLs expire quickly, so download right away.
     */
    async download(source: string | ResultResponse, options: DownloadOptions = {}): Promise<DownloadedFile> {
        const url = typeof source === "string" ? source : source.result?.sample;
        if (typeof url !== "string" || url === "") {
            throw new BflError("Nothing to download: the result has no sample URL.");
        }
        let parsed: URL;
        try {
            parsed = new URL(url);
        } catch {
            throw new BflError(`Invalid download URL "${url}".`);
        }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            throw new BflError(`Refusing to download from "${parsed.protocol}" URLs.`);
        }

        const { data, headers } = await this.#transport.fetchBinary({
            method: "GET",
            url: parsed.toString(),
            headers: { accept: "*/*" },
            signal: options.signal,
            timeoutMs: options.timeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS,
        });
        const contentType = headers.get("content-type");
        return { data, contentType, extension: extensionFor(contentType, parsed) };
    }

    /** Returns the credit balance of the account. */
    async credits(options: RequestOptions = {}): Promise<CreditsResponse> {
        return this.#api<CreditsResponse>("GET", "/v1/credits", { retry: "idempotent", ...options });
    }

    /** @internal */
    async _request<T>(method: "GET" | "POST", path: string, init: { body?: unknown; retry: RetryPolicy } & RequestOptions): Promise<T> {
        return this.#api<T>(method, path, init);
    }

    async #api<T>(method: "GET" | "POST", path: string, init: { body?: unknown; retry: RetryPolicy } & RequestOptions): Promise<T> {
        const response = await this.#transport.request<T>({
            method,
            url: `${this.baseUrl}${path}`,
            headers: this.#authHeaders(),
            body: init.body,
            signal: init.signal,
            timeoutMs: init.timeoutMs ?? this.#timeoutMs,
            retry: init.retry,
        });
        return response.body;
    }

    #authHeaders(): Record<string, string> {
        return { "user-agent": `bfl-js/${VERSION}`, ...this.#headers, "x-key": this.#apiKey };
    }

    /** Only send the API key to HTTPS hosts of BFL (or explicitly trusted hosts). */
    #checkPollingUrl(pollingUrl: string): string {
        let url: URL;
        try {
            url = new URL(pollingUrl);
        } catch {
            throw new BflError(`Invalid polling URL "${pollingUrl}".`);
        }
        const base = new URL(this.baseUrl);
        const host = url.hostname.toLowerCase();
        const sameOrigin = url.origin === base.origin;
        const trustedHost = host === "bfl.ai" || host.endsWith(".bfl.ai") || this.#trustedHosts.has(host) || host === base.hostname;
        if (!sameOrigin && !(url.protocol === "https:" && trustedHost)) {
            throw new BflError(`Refusing to send the API key to untrusted polling URL host "${url.host}". Add it to \`trustedHosts\` if this is intended.`);
        }
        return url.toString();
    }

    /** Hides the API key from `console.log` and `JSON.stringify`. */
    toJSON(): Record<string, unknown> {
        return { baseUrl: this.baseUrl };
    }
}

/**
 * Finetune management. LoRAs for the FLUX.2 [klein] `-finetuned` endpoints are uploaded in the BFL Dashboard;
 * the former training API was retired by BFL in October 2025.
 */
export class FinetunesApi {
    constructor(private readonly client: BflClient) {}

    /** Lists the finetunes of your account. */
    async list(options: RequestOptions = {}): Promise<FinetuneListResponse> {
        return this.client._request("GET", "/v1/my_finetunes", { retry: "idempotent", ...options });
    }

    /** Returns training parameters and metadata of a finetune. */
    async get(finetuneId: string, options: RequestOptions = {}): Promise<FinetuneDetailsResponse> {
        return this.client._request("GET", `/v1/finetune_details?finetune_id=${encodeURIComponent(requireId(finetuneId))}`, {
            retry: "idempotent",
            ...options,
        });
    }

    /** Deletes a finetune. */
    async delete(finetuneId: string, options: RequestOptions = {}): Promise<DeleteFinetuneResponse> {
        return this.client._request("POST", "/v1/delete_finetune", {
            body: { finetune_id: requireId(finetuneId) },
            retry: "rate-limit-only",
            ...options,
        });
    }
}

function requireId(id: string): string {
    if (typeof id !== "string" || id.trim() === "") throw new BflError("A finetune id is required.");
    return id;
}

function resolveTask(task: TaskReference): { id: string; pollingUrl?: string } {
    if (typeof task === "string") {
        if (task.trim() === "") throw new BflError("A task id is required.");
        return { id: task };
    }
    if (!isRecord(task) || typeof task.id !== "string" || task.id === "") {
        throw new BflError("A task id or submit response is required.");
    }
    const pollingUrl = typeof task.polling_url === "string" && task.polling_url !== "" ? task.polling_url : undefined;
    return { id: task.id, pollingUrl };
}

function isResultResponse(value: unknown): value is ResultResponse {
    return isRecord(value) && typeof value.id === "string" && typeof value.status === "string" && KNOWN_STATUSES.has(value.status);
}

function describeDetails(result: ResultResponse): string {
    const details = result.details;
    if (!isRecord(details)) return "";
    const message = details.error ?? details.message;
    return typeof message === "string" ? `: ${message}` : "";
}

function normalizeBaseUrl(value: string): string {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new BflError(`Invalid base URL "${value}".`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new BflError(`Invalid base URL "${value}": only http(s) is supported.`);
    }
    return url.toString().replace(/\/+$/, "");
}

function positive(value: number | undefined, name: string): number | undefined {
    if (value === undefined) return undefined;
    if (!Number.isFinite(value) || value <= 0) throw new BflError(`\`${name}\` must be a positive number.`);
    return value;
}

function nonNegative(value: number | undefined, name: string): number | undefined {
    if (value === undefined) return undefined;
    if (!Number.isFinite(value) || value < 0) throw new BflError(`\`${name}\` must be zero or a positive number.`);
    return value;
}

function readEnv(name: string): string | undefined {
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    return env?.[name];
}

const EXTENSIONS: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "application/octet-stream": "bin",
};

/** Derives a file extension from a content type, falling back to the URL path. */
export function extensionFor(contentType: string | null, url: URL): string {
    const type = contentType?.split(";")[0]?.trim().toLowerCase();
    if (type && EXTENSIONS[type] && EXTENSIONS[type] !== "bin") return EXTENSIONS[type];
    const match = /\.([a-z0-9]{2,5})$/i.exec(url.pathname);
    if (match?.[1]) {
        const ext = match[1].toLowerCase();
        return ext === "jpeg" ? "jpg" : ext;
    }
    return type && EXTENSIONS[type] ? EXTENSIONS[type] : "bin";
}
