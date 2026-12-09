import { describe, expect, it } from "vitest";
import { BflApiError, BflError, extensionFor } from "../src/index.js";
import { createClient, hangingReply, jsonResponse, mockFetch } from "./helpers.js";

const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

describe("download", () => {
    it("downloads a result without sending the API key", async () => {
        const { fetch, calls } = mockFetch(new Response(bytes, { headers: { "content-type": "image/jpeg" } }));
        const file = await createClient(fetch).download({
            id: "x",
            status: "Ready",
            result: { sample: "https://delivery-eu1.bfl.ai/results/abc/sample.jpeg?se=1&sig=2" },
        });
        expect(file.data).toEqual(bytes);
        expect(file.contentType).toBe("image/jpeg");
        expect(file.extension).toBe("jpg");
        expect(calls[0]?.headers["x-key"]).toBeUndefined();
        expect(calls[0]?.headers.accept).toBe("*/*");
    });

    it("accepts a plain URL and derives the extension from the path", async () => {
        const { fetch } = mockFetch(new Response(bytes, { headers: { "content-type": "application/octet-stream" } }));
        const file = await createClient(fetch).download("https://delivery.bfl.ai/v/clip.mp4");
        expect(file.extension).toBe("mp4");
    });

    it("retries transient download failures", async () => {
        const { fetch, calls } = mockFetch(new TypeError("reset"), jsonResponse({}, 503), new Response(bytes, { headers: { "content-type": "image/png" } }));
        await expect(createClient(fetch).download("https://delivery.bfl.ai/a")).resolves.toMatchObject({ extension: "png" });
        expect(calls).toHaveLength(3);
    });

    it("throws for expired URLs", async () => {
        const { fetch } = mockFetch(new Response("<Error>AuthenticationFailed</Error>", { status: 403 }));
        const error = await createClient(fetch).download("https://delivery.bfl.ai/a").catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BflApiError);
        expect((error as BflApiError).status).toBe(403);
    });

    it("gives up after maxRetries connection failures", async () => {
        const { fetch } = mockFetch(new Error("a"), new Error("b"));
        await expect(createClient(fetch, { maxRetries: 1 }).download("https://delivery.bfl.ai/a")).rejects.toThrow(/Request failed/);
    });

    it("supports timeouts", async () => {
        const { fetch } = mockFetch(hangingReply());
        await expect(createClient(fetch).download("https://delivery.bfl.ai/a", { timeoutMs: 10 })).rejects.toThrow(/timed out/);
    });

    it.each([
        [{ id: "x", status: "Ready", result: {} }, /no sample URL/],
        [{ id: "x", status: "Pending" }, /no sample URL/],
        ["", /no sample URL/],
        ["::nope", /Invalid download URL/],
        ["file:///etc/passwd", /Refusing to download/],
        ["data:image/png;base64,AAAA", /Refusing to download/],
    ])("rejects %j", async (source, message) => {
        const { fetch } = mockFetch();
        await expect(createClient(fetch).download(source as never)).rejects.toThrow(message);
        expect(fetch).not.toHaveBeenCalled();
        await expect(createClient(fetch).download(source as never)).rejects.toBeInstanceOf(BflError);
    });
});

describe("extensionFor", () => {
    const url = (path: string) => new URL(`https://delivery.bfl.ai${path}`);
    it.each([
        ["image/jpeg", "/x", "jpg"],
        ["image/png; charset=binary", "/x", "png"],
        ["image/webp", "/x", "webp"],
        ["video/mp4", "/x", "mp4"],
        [null, "/x.JPEG", "jpg"],
        [null, "/x.webm", "webm"],
        ["application/octet-stream", "/x", "bin"],
        ["text/weird", "/x", "bin"],
        [null, "/x", "bin"],
    ])("%s + %s -> %s", (contentType, path, expected) => {
        expect(extensionFor(contentType, url(path))).toBe(expected);
    });
});
