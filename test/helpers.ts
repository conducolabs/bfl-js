import { vi } from "vitest";
import { BflClient, type BflClientOptions } from "../src/index.js";

export const API_KEY = "test-api-key";

export type MockReply = Response | Error | ((url: string, init: RequestInit) => Response | Promise<Response>);

export interface RecordedCall {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: unknown;
    signal: AbortSignal | undefined;
}

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", ...headers },
    });
}

export function textResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(body, { status, headers });
}

/** A fetch mock that answers with the given replies in order and records every call. */
export function mockFetch(...replies: MockReply[]) {
    const queue = [...replies];
    const calls: RecordedCall[] = [];
    const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
        const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
        calls.push({
            url,
            method: init.method ?? "GET",
            headers,
            body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
            signal: init.signal ?? undefined,
        });
        const reply = queue.shift();
        if (reply === undefined) throw new Error(`Unexpected request: ${init.method ?? "GET"} ${url}`);
        if (reply instanceof Error) throw reply;
        return typeof reply === "function" ? reply(url, init) : reply;
    });
    return { fetch, calls, remaining: () => queue.length };
}

export function createClient(fetch: BflClientOptions["fetch"], options: BflClientOptions = {}): BflClient {
    return new BflClient({ apiKey: API_KEY, fetch, retryBaseDelayMs: 0, ...options });
}

/** A fetch reply that never resolves until the request is aborted. */
export function hangingReply(): MockReply {
    return (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
        });
}

export const task = (id = "task-1") => ({ id, polling_url: `https://api.eu1.bfl.ai/v1/get_result?id=${id}` });
