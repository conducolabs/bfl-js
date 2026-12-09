import type { components } from "./generated/openapi.js";

/** All schemas of the BFL OpenAPI specification. */
export type Schemas = components["schemas"];

/** Status of a generation task as returned by `get_result` and webhooks. */
export type TaskStatus = Schemas["StatusResponse"];

/** One field-level validation issue of a 422 response. */
export type ValidationIssue = Schemas["ValidationError"];

/** Output format accepted by most image endpoints. */
export type OutputFormat = Schemas["OutputFormat"];

/** Region of the API endpoint. `global` routes across all clusters with automatic failover. */
export type BflRegion = "global" | "eu" | "us";

/** Response of a submitted task when polling is used. */
export type AsyncTask = Schemas["AsyncResponse"];

/** Response of a submitted task when `webhook_url` was set. */
export type AsyncWebhookTask = Schemas["AsyncWebhookResponse"];

/** Response of any submit call. */
export type SubmitResponse = AsyncTask | AsyncWebhookTask;

/** Something that identifies a task: its id or a submit response. */
export type TaskReference = string | { id: string; polling_url?: string | null };

/** Media result of a finished task. Additional fields depend on the endpoint. */
export interface GenerationResult {
    /** Signed download URL of the generated image or video. Expires after a short time. */
    sample?: string;
    /** Several download URLs, for endpoints that return more than one output. */
    samples?: unknown;
    /** The prompt that was used. */
    prompt?: string | null;
    /** The automatically upsampled prompt, if any. */
    upsampled_prompt?: string | null;
    /** Seed used for the generation. */
    seed?: number | null;
    /** Download URL of a draft-cache bundle (FLUX 3 video draft mode). */
    draft_cache?: string;
    [key: string]: unknown;
}

/** Response of `get_result` (and payload of webhooks). */
export interface ResultResponse {
    id: string;
    status: TaskStatus;
    result?: GenerationResult | null;
    progress?: number | null;
    details?: Record<string, unknown> | null;
    preview?: Record<string, unknown> | null;
    /** Settled cost in credits, present once the task is settled. */
    cost?: number;
}

/** A `get_result` response with status `Ready`. */
export interface ReadyResult extends ResultResponse {
    status: "Ready";
    result: GenerationResult;
}

export type CreditsResponse = Schemas["CreditsResponse"];
export type FinetuneListResponse = Schemas["MyFinetunesResponse"];
export type FinetuneDetailsResponse = Schemas["FinetuneDetailResponse"];
export type DeleteFinetuneResponse = Schemas["DeleteFinetuneResponse"];

/** Options accepted by every request method. */
export interface RequestOptions {
    /** Abort the request. */
    signal?: AbortSignal;
    /** Per-request timeout in milliseconds. Overrides the client default. */
    timeoutMs?: number;
}

/** Options for waiting on a task. */
export interface WaitOptions {
    /** Abort waiting. */
    signal?: AbortSignal;
    /** Give up after this many milliseconds. Default: 15 minutes. */
    timeoutMs?: number;
    /** First delay between two polls in milliseconds. Default: 1000. */
    pollIntervalMs?: number;
    /** Upper bound for the delay between two polls in milliseconds. Default: 5000. */
    maxPollIntervalMs?: number;
    /**
     * How long `Task not found` is treated as "not visible yet" right after submitting, in milliseconds.
     * A freshly submitted task can briefly be unknown to `get_result`. Default: 15000.
     */
    notFoundGraceMs?: number;
    /** Called after every poll with the latest response. */
    onProgress?: (result: ResultResponse) => void;
}

/** A downloaded result file. */
export interface DownloadedFile {
    data: Uint8Array;
    /** Value of the `Content-Type` header, e.g. `image/jpeg`. */
    contentType: string | null;
    /** Suggested file extension without dot, derived from the content type or URL, e.g. `jpg`. */
    extension: string;
}
