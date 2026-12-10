import { afterEach, describe, expect, it, vi } from "vitest";
import { BflClient, BflError, MODEL_IDS, REGION_BASE_URLS, VERSION } from "../src/index.js";
import { API_KEY, createClient, jsonResponse, mockFetch, task } from "./helpers.js";

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("BflClient construction", () => {
    it("uses the global endpoint by default", () => {
        const client = new BflClient({ apiKey: API_KEY, fetch: mockFetch().fetch });
        expect(client.baseUrl).toBe("https://api.bfl.ai");
    });

    it.each(Object.entries(REGION_BASE_URLS))("supports region %s", (region, url) => {
        const client = new BflClient({ apiKey: API_KEY, region: region as keyof typeof REGION_BASE_URLS, fetch: mockFetch().fetch });
        expect(client.baseUrl).toBe(url);
    });

    it("prefers a custom base URL and strips trailing slashes", () => {
        const client = new BflClient({ apiKey: API_KEY, region: "eu", baseUrl: "https://proxy.example.com/bfl//", fetch: mockFetch().fetch });
        expect(client.baseUrl).toBe("https://proxy.example.com/bfl");
    });

    it("reads the API key from BFL_API_KEY", async () => {
        vi.stubEnv("BFL_API_KEY", "  env-key  ");
        const { fetch, calls } = mockFetch(jsonResponse({ credits: 1 }));
        const client = new BflClient({ fetch });
        await client.credits();
        expect(calls[0]?.headers["x-key"]).toBe("env-key");
    });

    it.each([undefined, "", "   "])("rejects a missing API key (%j)", (apiKey) => {
        vi.stubEnv("BFL_API_KEY", "");
        expect(() => new BflClient({ apiKey, fetch: mockFetch().fetch })).toThrow(/API key is required/);
    });

    it("rejects unknown regions", () => {
        // @ts-expect-error invalid region on purpose
        expect(() => new BflClient({ apiKey: API_KEY, region: "us1", fetch: mockFetch().fetch })).toThrow(/Unknown region "us1"/);
    });

    it.each(["not a url", "ftp://api.bfl.ai"])("rejects invalid base URL %s", (baseUrl) => {
        expect(() => new BflClient({ apiKey: API_KEY, baseUrl, fetch: mockFetch().fetch })).toThrow(/Invalid base URL/);
    });

    it.each([
        ["timeoutMs", 0],
        ["timeoutMs", Number.NaN],
        ["maxRetries", -1],
        ["retryBaseDelayMs", -5],
    ])("validates %s = %s", (key, value) => {
        expect(() => new BflClient({ apiKey: API_KEY, fetch: mockFetch().fetch, [key]: value })).toThrow(BflError);
    });

    it("requires a fetch implementation", () => {
        vi.stubGlobal("fetch", undefined);
        try {
            expect(() => new BflClient({ apiKey: API_KEY })).toThrow(/No fetch implementation/);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("falls back to the global fetch", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({ credits: 3 }));
        vi.stubGlobal("fetch", fetch);
        try {
            await expect(new BflClient({ apiKey: API_KEY }).credits()).resolves.toEqual({ credits: 3 });
            expect(calls).toHaveLength(1);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("never exposes the API key when serialized", () => {
        const client = createClient(mockFetch().fetch);
        expect(JSON.stringify(client)).not.toContain(API_KEY);
        expect(Object.values(client).join(" ")).not.toContain(API_KEY);
    });
});

describe("submit", () => {
    it("posts the input as JSON with authentication headers", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({ ...task(), cost: 3, input_mp: 0, output_mp: 1.05 }));
        const client = createClient(fetch, { headers: { "x-custom": "1" } });

        const response = await client.submit("flux-2-pro", { prompt: "A lighthouse", width: 1024, height: 1024, seed: 42 });

        expect(response).toEqual({ ...task(), cost: 3, input_mp: 0, output_mp: 1.05 });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({
            url: "https://api.bfl.ai/v1/flux-2-pro",
            method: "POST",
            body: { prompt: "A lighthouse", width: 1024, height: 1024, seed: 42 },
        });
        expect(calls[0]?.headers).toMatchObject({
            "x-key": API_KEY,
            "content-type": "application/json",
            accept: "application/json",
            "user-agent": `bfl-js/${VERSION}`,
            "x-custom": "1",
        });
    });

    it("does not let custom headers override the API key", async () => {
        const { fetch, calls } = mockFetch(jsonResponse(task()));
        await createClient(fetch, { headers: { "x-key": "other" } }).submit("flux-dev", { prompt: "x" });
        expect(calls[0]?.headers["x-key"]).toBe(API_KEY);
    });

    it.each(MODEL_IDS)("targets /v1/%s", async (model) => {
        const { fetch, calls } = mockFetch(jsonResponse(task()));
        await createClient(fetch).submit(model, { prompt: "test" } as never);
        expect(calls[0]?.url).toBe(`https://api.bfl.ai/v1/${model}`);
    });

    it("returns the webhook confirmation when webhook_url is set", async () => {
        const reply = { id: "t", status: "processing", webhook_url: "https://example.com/hook" };
        const { fetch, calls } = mockFetch(jsonResponse(reply));
        const response = await createClient(fetch).submit("flux-kontext-pro", {
            prompt: "x",
            webhook_url: "https://example.com/hook",
            webhook_secret: "s3cret",
        });
        expect(response).toEqual(reply);
        expect(calls[0]?.body).toMatchObject({ webhook_secret: "s3cret" });
    });

    it("rejects unknown models without sending a request", async () => {
        const { fetch } = mockFetch();
        // @ts-expect-error removed model on purpose
        await expect(createClient(fetch).submit("flux-pro", { prompt: "x" })).rejects.toThrow(/Unknown model "flux-pro"/);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("rejects non-object input", async () => {
        const { fetch } = mockFetch();
        await expect(createClient(fetch).submit("flux-2-pro", null as never)).rejects.toThrow(/must be an object/);
        await expect(createClient(fetch).submit("flux-2-pro", ["x"] as never)).rejects.toThrow(/must be an object/);
    });

    it("rejects responses without a task id", async () => {
        const { fetch } = mockFetch(jsonResponse({ status: "ok" }));
        await expect(createClient(fetch).submit("flux-2-pro", { prompt: "x" })).rejects.toThrow(/missing task id/);
    });
});

describe("submitCustom", () => {
    it("submits to endpoints unknown to the SDK", async () => {
        const { fetch, calls } = mockFetch(jsonResponse(task()));
        await createClient(fetch).submitCustom("flux-4-image", { prompt: "x" });
        expect(calls[0]?.url).toBe("https://api.bfl.ai/v1/flux-4-image");
    });

    it.each(["", "../credits", "flux-tools/../x", "/flux", "a b", "https://evil.example.com", "flux?x=1"])(
        "rejects unsafe endpoint %j",
        async (endpoint) => {
            const { fetch } = mockFetch();
            await expect(createClient(fetch).submitCustom(endpoint, {})).rejects.toThrow(/Invalid endpoint/);
            expect(fetch).not.toHaveBeenCalled();
        },
    );
});

describe("generate", () => {
    it("submits, polls the polling_url and returns the ready result", async () => {
        const ready = { id: "task-1", status: "Ready", result: { sample: "https://delivery.bfl.ai/x.jpg", seed: 1 } };
        const { fetch, calls } = mockFetch(
            jsonResponse(task()),
            jsonResponse({ id: "task-1", status: "Pending", progress: 0.4 }),
            jsonResponse(ready),
        );
        const onSubmitted = vi.fn();
        const onProgress = vi.fn();

        const result = await createClient(fetch).generate("flux-2-klein-4b", { prompt: "x" }, { pollIntervalMs: 0, onSubmitted, onProgress });

        expect(result).toEqual(ready);
        expect(onSubmitted).toHaveBeenCalledWith(task());
        expect(onProgress).toHaveBeenCalledTimes(2);
        expect(calls.map((call) => call.url)).toEqual([
            "https://api.bfl.ai/v1/flux-2-klein-4b",
            task().polling_url,
            task().polling_url,
        ]);
    });

    it("refuses to combine polling with webhook_url", async () => {
        const { fetch } = mockFetch();
        await expect(createClient(fetch).generate("flux-2-pro", { prompt: "x", webhook_url: "https://example.com" }))
            .rejects.toThrow(/cannot be combined with webhook_url/);
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe("credits and finetunes", () => {
    it("reads the credit balance", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({ credits: 1977.37 }));
        await expect(createClient(fetch).credits()).resolves.toEqual({ credits: 1977.37 });
        expect(calls[0]).toMatchObject({ url: "https://api.bfl.ai/v1/credits", method: "GET" });
    });

    it("lists finetunes", async () => {
        const { fetch, calls } = mockFetch(jsonResponse({ finetunes: ["a", "b"] }));
        await expect(createClient(fetch).finetunes.list()).resolves.toEqual({ finetunes: ["a", "b"] });
        expect(calls[0]?.url).toBe("https://api.bfl.ai/v1/my_finetunes");
    });

    it("gets finetune details with an encoded id", async () => {
        const details = { finetune_details: { trigger_word: "TOK" } };
        const { fetch, calls } = mockFetch(jsonResponse(details));
        await expect(createClient(fetch).finetunes.get("org/my lora")).resolves.toEqual(details);
        expect(calls[0]?.url).toBe("https://api.bfl.ai/v1/finetune_details?finetune_id=org%2Fmy%20lora");
    });

    it("deletes a finetune", async () => {
        const reply = { status: "ok", message: "deleted", deleted_finetune_id: "a", timestamp: "2026-01-01" };
        const { fetch, calls } = mockFetch(jsonResponse(reply));
        await expect(createClient(fetch).finetunes.delete("a")).resolves.toEqual(reply);
        expect(calls[0]).toMatchObject({ url: "https://api.bfl.ai/v1/delete_finetune", method: "POST", body: { finetune_id: "a" } });
    });

    it.each(["", "  "])("requires a finetune id (%j)", async (id) => {
        const client = createClient(mockFetch().fetch);
        await expect(client.finetunes.get(id)).rejects.toThrow(/finetune id is required/);
        await expect(client.finetunes.delete(id)).rejects.toThrow(/finetune id is required/);
    });

    it("generates with a finetune", async () => {
        const { fetch, calls } = mockFetch(jsonResponse(task()));
        await createClient(fetch).submit("flux-pro-1.1-ultra-finetuned", { finetune_id: "my-lora", finetune_strength: 1.2, prompt: "TOK" });
        expect(calls[0]?.body).toEqual({ finetune_id: "my-lora", finetune_strength: 1.2, prompt: "TOK" });
    });
});
