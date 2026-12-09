import { describe, expect, it, vi } from "vitest";
import {
    BflApiError,
    BflAuthenticationError,
    BflConnectionError,
    BflInsufficientCreditsError,
    BflRateLimitError,
    BflTimeoutError,
    BflValidationError,
} from "../src/index.js";
import { createApiError, parseRetryAfter, sleep } from "../src/http.js";
import { API_KEY, createClient, hangingReply, jsonResponse, mockFetch, textResponse } from "./helpers.js";

describe("error mapping", () => {
    it("maps 422 validation errors including field details", async () => {
        const body = { detail: [{ loc: ["body", "width"], msg: "Input should be a multiple of 16", type: "value_error" }] };
        const { fetch } = mockFetch(jsonResponse(body, 422));
        const error = await createClient(fetch).submit("flux-2-pro", { prompt: "x", width: 1000 }).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BflValidationError);
        const validation = error as BflValidationError;
        expect(validation.status).toBe(422);
        expect(validation.issues).toEqual(body.detail);
        expect(validation.body).toEqual(body);
        expect(validation.request).toEqual({ method: "POST", url: "https://api.bfl.ai/v1/flux-2-pro" });
        expect(validation.message).toContain("body.width: Input should be a multiple of 16");
        expect(validation.message).not.toContain(API_KEY);
    });

    it.each([
        [401, BflAuthenticationError],
        [403, BflAuthenticationError],
        [402, BflInsufficientCreditsError],
        [400, BflValidationError],
        [404, BflApiError],
        [500, BflApiError],
    ])("maps HTTP %i to %s", async (status, ErrorClass) => {
        const { fetch } = mockFetch(jsonResponse({ detail: "nope" }, status));
        const error = await createClient(fetch).submit("flux-2-pro", { prompt: "x" }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ErrorClass);
        expect((error as BflApiError).status).toBe(status);
        expect((error as BflApiError).message).toContain(": nope");
    });

    it("keeps non-JSON error bodies", async () => {
        const { fetch } = mockFetch(textResponse("<html>Bad Gateway</html>", 500));
        const error = (await createClient(fetch).credits().catch((e: unknown) => e)) as BflApiError;
        expect(error.body).toBe("<html>Bad Gateway</html>");
        expect(error.message).toContain("Bad Gateway");
    });

    it.each([
        [{ message: "msg" }, "msg"],
        [{ error: "err" }, "err"],
        [{ error: { message: "nested" } }, "nested"],
        [{ details: { error: "from details" } }, "from details"],
        [{ unrelated: true }, undefined],
        [null, undefined],
        [42, undefined],
    ])("extracts the error message from %j", (body, expected) => {
        const error = createApiError(500, body, { method: "GET", url: "u" });
        if (expected) expect(error.message).toMatch(new RegExp(`: ${expected}$`));
        else expect(error.message).toBe("BFL API request failed with status 500 (GET u)");
    });

    it("handles empty response bodies", async () => {
        const { fetch } = mockFetch(new Response(null, { status: 200 }));
        await expect(createClient(fetch).finetunes.list()).resolves.toBeNull();
    });
});

describe("retries", () => {
    it("retries 429 on submit and honours Retry-After", async () => {
        const { fetch, calls } = mockFetch(
            jsonResponse({ detail: "Too many" }, 429, { "retry-after": "0" }),
            jsonResponse({ id: "t", polling_url: "https://api.bfl.ai/v1/get_result?id=t" }),
        );
        await expect(createClient(fetch).submit("flux-2-pro", { prompt: "x" })).resolves.toMatchObject({ id: "t" });
        expect(calls).toHaveLength(2);
    });

    it("throws BflRateLimitError once retries are exhausted", async () => {
        const { fetch, calls } = mockFetch(
            jsonResponse({}, 429, { "retry-after": "0" }),
            jsonResponse({}, 429, { "retry-after": "0" }),
        );
        const error = await createClient(fetch, { maxRetries: 1 }).submit("flux-2-pro", { prompt: "x" }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BflRateLimitError);
        expect((error as BflRateLimitError).retryAfterMs).toBe(0);
        expect(calls).toHaveLength(2);
    });

    it("does not retry server errors on submit (no duplicate charges)", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({}, 503));
        await expect(createClient(fetch).submit("flux-2-pro", { prompt: "x" })).rejects.toBeInstanceOf(BflApiError);
        expect(calls).toHaveLength(1);
    });

    it("does not retry connection errors on submit", async () => {
        const { fetch, calls } = mockFetch(new TypeError("fetch failed", { cause: new Error("ECONNRESET") }));
        const error = await createClient(fetch).submit("flux-2-pro", { prompt: "x" }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BflConnectionError);
        expect((error as BflConnectionError).message).toContain("fetch failed (ECONNRESET)");
        expect((error as BflConnectionError).request.method).toBe("POST");
        expect(calls).toHaveLength(1);
    });

    it("retries transient errors on idempotent requests", async () => {
        const { fetch, calls } = mockFetch(
            new TypeError("fetch failed"),
            jsonResponse({}, 502),
            jsonResponse({ credits: 5 }),
        );
        await expect(createClient(fetch).credits()).resolves.toEqual({ credits: 5 });
        expect(calls).toHaveLength(3);
    });

    it("gives up on idempotent requests after maxRetries", async () => {
        const { fetch, calls } = mockFetch(new Error("down"), new Error("down"), new Error("down"));
        await expect(createClient(fetch, { maxRetries: 2 }).credits()).rejects.toThrow(/Request failed: GET .*: down/);
        expect(calls).toHaveLength(3);
    });

    it("can disable retries", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({}, 429));
        await expect(createClient(fetch, { maxRetries: 0 }).credits()).rejects.toBeInstanceOf(BflRateLimitError);
        expect(calls).toHaveLength(1);
    });

    it("uses exponential backoff when no Retry-After is given", async () => {
        vi.useFakeTimers();
        try {
            const { fetch, calls } = mockFetch(jsonResponse({}, 503), jsonResponse({ credits: 1 }));
            const promise = createClient(fetch, { retryBaseDelayMs: 1000 }).credits();
            await vi.advanceTimersByTimeAsync(999);
            expect(calls).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(300);
            await expect(promise).resolves.toEqual({ credits: 1 });
            expect(calls).toHaveLength(2);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe("timeouts and cancellation", () => {
    it("throws BflTimeoutError when a request takes too long", async () => {
        const { fetch } = mockFetch(hangingReply());
        await expect(createClient(fetch, { timeoutMs: 20 }).credits()).rejects.toBeInstanceOf(BflTimeoutError);
    });

    it("supports a per-request timeout", async () => {
        const { fetch } = mockFetch(hangingReply());
        await expect(createClient(fetch).credits({ timeoutMs: 20 })).rejects.toThrow(/timed out after 20 ms/);
    });

    it("rejects with the abort reason when the caller aborts", async () => {
        const { fetch } = mockFetch(hangingReply());
        const controller = new AbortController();
        const promise = createClient(fetch).credits({ signal: controller.signal });
        controller.abort(new Error("user abort"));
        await expect(promise).rejects.toThrow("user abort");
    });

    it("rejects immediately for an already aborted signal", async () => {
        const { fetch } = mockFetch(hangingReply());
        await expect(createClient(fetch).credits({ signal: AbortSignal.abort(new Error("early")) })).rejects.toThrow("early");
    });

    it("stops waiting between retries when aborted", async () => {
        const controller = new AbortController();
        const { fetch } = mockFetch(jsonResponse({}, 503, { "retry-after": "10" }));
        const promise = createClient(fetch).credits({ signal: controller.signal });
        setTimeout(() => controller.abort(new Error("stop")), 10);
        await expect(promise).rejects.toThrow("stop");
    });
});

describe("helpers", () => {
    it.each([
        [null, undefined],
        ["", undefined],
        ["3", 3000],
        ["0.5", 500],
        ["-2", 0],
        ["garbage", undefined],
    ])("parseRetryAfter(%j) = %j", (value, expected) => {
        expect(parseRetryAfter(value)).toBe(expected);
    });

    it("parses HTTP-date Retry-After values", () => {
        const now = Date.parse("2026-01-01T00:00:00Z");
        expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:05 GMT", now)).toBe(5000);
        expect(parseRetryAfter("Wed, 31 Dec 2025 23:59:00 GMT", now)).toBe(0);
    });

    it("sleep resolves and can be aborted", async () => {
        await expect(sleep(1)).resolves.toBeUndefined();
        await expect(sleep(1, AbortSignal.abort(new Error("x")))).rejects.toThrow("x");
        const controller = new AbortController();
        const pending = sleep(10_000, controller.signal);
        controller.abort(new Error("later"));
        await expect(pending).rejects.toThrow("later");
    });
});
