import { describe, expect, it, vi } from "vitest";
import { BflError, BflModerationError, BflTaskError, BflTimeoutError, moderationReasons } from "../src/index.js";
import { API_KEY, createClient, jsonResponse, mockFetch, task } from "./helpers.js";

describe("getResult", () => {
    it("polls get_result by id on the configured base URL", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({ id: "a b", status: "Pending", progress: 0.1 }));
        await createClient(fetch, { region: "eu" }).getResult("a b");
        expect(calls[0]).toMatchObject({ url: "https://api.eu.bfl.ai/v1/get_result?id=a%20b", method: "GET" });
        expect(calls[0]?.headers["x-key"]).toBe(API_KEY);
    });

    it("follows the polling_url of a submit response", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({ id: "task-1", status: "Ready", result: { sample: "s" } }));
        const result = await createClient(fetch).getResult(task());
        expect(result.status).toBe("Ready");
        expect(calls[0]?.url).toBe(task().polling_url);
    });

    it("falls back to the id when polling_url is missing (webhook submissions)", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({ id: "w", status: "Pending" }));
        await createClient(fetch).getResult({ id: "w", polling_url: null });
        expect(calls[0]?.url).toBe("https://api.bfl.ai/v1/get_result?id=w");
    });

    it.each([
        "https://evil.example.com/v1/get_result?id=x",
        "http://api.bfl.ai/v1/get_result?id=x",
        "https://bfl.ai.evil.example.com/v1/get_result?id=x",
        "not a url",
    ])("refuses to send the API key to %s", async (pollingUrl) => {
        const { fetch } = mockFetch();
        await expect(createClient(fetch).getResult({ id: "x", polling_url: pollingUrl })).rejects.toThrow(BflError);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("accepts explicitly trusted hosts and the base URL origin", async () => {
        const { fetch, calls } = mockFetch(
            jsonResponse({ id: "x", status: "Pending" }),
            jsonResponse({ id: "x", status: "Pending" }),
        );
        const client = createClient(fetch, { baseUrl: "http://localhost:8080", trustedHosts: ["Results.Example.com"] });
        await client.getResult({ id: "x", polling_url: "https://results.example.com/poll?id=x" });
        await client.getResult({ id: "x", polling_url: "http://localhost:8080/v1/get_result?id=x" });
        expect(calls.map((c) => c.url)).toEqual(["https://results.example.com/poll?id=x", "http://localhost:8080/v1/get_result?id=x"]);
    });

    it("returns task bodies delivered with an error status (e.g. 503 for a failed task)", async () => {
        const body = { id: "x", status: "Error", details: { error: "boom" } };
        const { fetch, calls } = mockFetch(jsonResponse(body, 503));
        await expect(createClient(fetch).getResult("x")).resolves.toEqual(body);
        expect(calls).toHaveLength(1);
    });

    it("retries a 503 without task body", async () => {
        const { fetch, calls } = mockFetch(
            jsonResponse({ detail: "busy" }, 503, { "retry-after": "0" }),
            jsonResponse({ id: "x", status: "Pending" }),
        );
        await expect(createClient(fetch).getResult("x")).resolves.toMatchObject({ status: "Pending" });
        expect(calls).toHaveLength(2);
    });

    it("rejects unexpected response shapes", async () => {
        const { fetch } = mockFetch(jsonResponse({ id: "x", status: "SUCCESS" }));
        await expect(createClient(fetch).getResult("x")).rejects.toThrow(/Unexpected response from get_result/);
    });

    it.each([[""], [{ id: "" }], [null], [{}]])("requires a task reference (%j)", async (ref) => {
        await expect(createClient(mockFetch().fetch).getResult(ref as never)).rejects.toThrow(/task id/);
    });
});

describe("waitForResult", () => {
    it("polls through all pending states until Ready", async () => {
        const { fetch, calls } = mockFetch(
            jsonResponse({ id: "task-1", status: "Pending", progress: null }),
            jsonResponse({ id: "task-1", status: "Reasoning" }),
            jsonResponse({ id: "task-1", status: "Generating", progress: 0.5 }),
            jsonResponse({ id: "task-1", status: "Ready", result: { sample: "https://delivery.bfl.ai/a.png" }, cost: 3 }),
        );
        const statuses: string[] = [];
        const result = await createClient(fetch).waitForResult(task(), { pollIntervalMs: 0, onProgress: (r) => statuses.push(r.status) });
        expect(result.result.sample).toBe("https://delivery.bfl.ai/a.png");
        expect(result.cost).toBe(3);
        expect(statuses).toEqual(["Pending", "Reasoning", "Generating", "Ready"]);
        expect(calls).toHaveLength(4);
    });

    it("normalizes a missing result to an empty object", async () => {
        const { fetch } = mockFetch(jsonResponse({ id: "x", status: "Ready", result: null }));
        await expect(createClient(fetch).waitForResult("x")).resolves.toMatchObject({ result: {} });
    });

    it.each(["Request Moderated", "Content Moderated"])("throws BflModerationError for %s", async (status) => {
        const body = { id: "x", status, result: null, details: { "Moderation Reasons": ["Violence", 3, "Self Harm"] } };
        const { fetch } = mockFetch(jsonResponse(body));
        const error = (await createClient(fetch).waitForResult("x").catch((e: unknown) => e)) as BflModerationError;
        expect(error).toBeInstanceOf(BflModerationError);
        expect(error).toBeInstanceOf(BflTaskError);
        expect(error.reasons).toEqual(["Violence", "Self Harm"]);
        expect(error.message).toBe(`Task x was blocked by content moderation (${status}): Violence, Self Harm.`);
        expect(error.taskId).toBe("x");
        expect(error.status).toBe(status);
    });

    it("throws a moderation error without reasons", async () => {
        const { fetch } = mockFetch(jsonResponse({ id: "x", status: "Content Moderated" }));
        await expect(createClient(fetch).waitForResult("x")).rejects.toThrow("Task x was blocked by content moderation (Content Moderated).");
        expect(moderationReasons({ id: "x", status: "Content Moderated", details: { "Moderation Reasons": "no array" } })).toEqual([]);
    });

    it.each([
        [{ id: "x", status: "Error", details: { error: "GPU fell over" } }, 'Task x ended with status "Error": GPU fell over.'],
        [{ id: "x", status: "Error", details: { message: "msg" } }, 'Task x ended with status "Error": msg.'],
        [{ id: "x", status: "Error", details: { code: 1 } }, 'Task x ended with status "Error".'],
        [{ id: "x", status: "Task not found" }, 'Task x ended with status "Task not found".'],
        [{ id: "x", status: "No Card Generated" }, 'Task x ended with status "No Card Generated".'],
    ])("throws BflTaskError for %j", async (body, message) => {
        const { fetch } = mockFetch(jsonResponse(body));
        const error = (await createClient(fetch).waitForResult("x", { notFoundGraceMs: 0 }).catch((e: unknown) => e)) as BflTaskError;
        expect(error).toBeInstanceOf(BflTaskError);
        expect(error).not.toBeInstanceOf(BflModerationError);
        expect(error.message).toBe(message);
        expect(error.result).toEqual(body);
    });

    it("keeps polling while a fresh task is not visible yet", async () => {
        const { fetch, calls } = mockFetch(
            jsonResponse({ id: "x", status: "Task not found" }),
            jsonResponse({ id: "x", status: "Pending" }),
            jsonResponse({ id: "x", status: "Ready", result: { sample: "s" } }),
        );
        const onProgress = vi.fn();
        await expect(createClient(fetch).waitForResult("x", { pollIntervalMs: 0, onProgress })).resolves.toMatchObject({ status: "Ready" });
        expect(calls).toHaveLength(3);
        expect(onProgress.mock.calls.map(([result]) => result.status)).toEqual(["Pending", "Ready"]);
    });

    it("fails with Task not found once the grace period is over", async () => {
        const fetch = vi.fn(async () => jsonResponse({ id: "x", status: "Task not found" }));
        await expect(createClient(fetch).waitForResult("x", { pollIntervalMs: 5, notFoundGraceMs: 20 })).rejects.toThrow(/"Task not found"/);
        expect(fetch.mock.calls.length).toBeGreaterThan(1);
    });

    it("times out when the task does not finish", async () => {
        const fetch = vi.fn(async () => jsonResponse({ id: "x", status: "Pending" }));
        await expect(createClient(fetch).waitForResult("x", { timeoutMs: 30, pollIntervalMs: 5 })).rejects.toThrow(BflTimeoutError);
        expect(fetch.mock.calls.length).toBeGreaterThan(1);
    });

    it("backs off up to maxPollIntervalMs", async () => {
        vi.useFakeTimers();
        try {
            const times: number[] = [];
            const fetch = vi.fn(async () => {
                times.push(Date.now());
                return jsonResponse({ id: "x", status: times.length >= 5 ? "Ready" : "Pending", result: { sample: "s" } });
            });
            const promise = createClient(fetch).waitForResult("x", { pollIntervalMs: 100, maxPollIntervalMs: 200 });
            await vi.advanceTimersByTimeAsync(2000);
            await promise;
            const gaps = times.slice(1).map((t, i) => t - (times[i] ?? 0));
            expect(gaps).toEqual([100, 150, 200, 200]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("can be aborted while waiting", async () => {
        const fetch = vi.fn(async () => jsonResponse({ id: "x", status: "Pending" }));
        const controller = new AbortController();
        const promise = createClient(fetch).waitForResult("x", { signal: controller.signal, pollIntervalMs: 1000 });
        setTimeout(() => controller.abort(new Error("cancelled")), 10);
        await expect(promise).rejects.toThrow("cancelled");
    });

    it.each([
        [{ timeoutMs: 0 }],
        [{ maxPollIntervalMs: -1 }],
        [{ pollIntervalMs: -1 }],
        [{ notFoundGraceMs: -1 }],
    ])("validates options %j", async (options) => {
        await expect(createClient(mockFetch().fetch).waitForResult("x", options)).rejects.toThrow(BflError);
    });
});
