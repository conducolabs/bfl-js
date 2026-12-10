import { describe, expect, it } from "vitest";
import { BflError, parseWebhookPayload, verifyWebhookSecret, WEBHOOK_SECRET_HEADER } from "../src/index.js";

describe("verifyWebhookSecret", () => {
    it("uses the X-Webhook-Secret header", () => {
        expect(WEBHOOK_SECRET_HEADER).toBe("x-webhook-secret");
    });

    it("accepts the matching secret from a Fetch Headers object", () => {
        expect(verifyWebhookSecret(new Headers({ "X-Webhook-Secret": "s3cret" }), "s3cret")).toBe(true);
    });

    it("accepts Node.js style header objects (case-insensitive, arrays)", () => {
        expect(verifyWebhookSecret({ "x-webhook-secret": "s3cret" }, "s3cret")).toBe(true);
        expect(verifyWebhookSecret({ "X-Webhook-Secret": ["s3cret", "other"] }, "s3cret")).toBe(true);
        expect(verifyWebhookSecret({ "content-type": "application/json", "X-WEBHOOK-SECRET": "s3cret" }, "s3cret")).toBe(true);
    });

    it.each([
        [{ "x-webhook-secret": "wrong" }],
        [{ "x-webhook-secret": "s3cre" }],
        [{ "x-webhook-secret": "s3cret!" }],
        [{ "x-webhook-secret": "" }],
        [{ "x-webhook-secret": undefined }],
        [{ "x-webhook-secret": [] }],
        [{}],
        [new Headers()],
    ])("rejects %j", (headers) => {
        expect(verifyWebhookSecret(headers as never, "s3cret")).toBe(false);
    });

    it("handles multi-byte secrets", () => {
        expect(verifyWebhookSecret({ "x-webhook-secret": "geheim-ä€" }, "geheim-ä€")).toBe(true);
        expect(verifyWebhookSecret({ "x-webhook-secret": "geheim-ä" }, "geheim-ä€")).toBe(false);
    });

    it("requires an expected secret", () => {
        expect(() => verifyWebhookSecret({}, "")).toThrow(BflError);
    });
});

describe("parseWebhookPayload", () => {
    const payload = { id: "task-1", status: "Ready", result: { sample: "https://delivery.bfl.ai/x.png" } };

    it.each([
        ["string", JSON.stringify(payload)],
        ["bytes", new TextEncoder().encode(JSON.stringify(payload))],
        ["object", payload],
    ])("parses a %s body", (_kind, body) => {
        expect(parseWebhookPayload(body)).toEqual(payload);
    });

    it("rejects invalid JSON", () => {
        expect(() => parseWebhookPayload("{nope")).toThrow(/not valid JSON/);
    });

    it.each([[{ status: "Ready" }], [{ id: "x" }], ["[]"], ["null"]])("rejects payload %j", (body) => {
        expect(() => parseWebhookPayload(body as never)).toThrow(/`id` and `status` are required/);
    });
});
