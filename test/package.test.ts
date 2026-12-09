import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import BflClientDefault, * as sdk from "../src/index.js";
import type { ModelInput, ReadyResult, SubmitResponse } from "../src/index.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

describe("package", () => {
    it("exports a VERSION matching package.json", () => {
        expect(sdk.VERSION).toBe(pkg.version);
    });

    it("exports the client as default and named export", () => {
        expect(BflClientDefault).toBe(sdk.BflClient);
    });

    it("exports the public API", () => {
        expect(Object.keys(sdk).sort()).toEqual([
            "BflApiError",
            "BflAuthenticationError",
            "BflClient",
            "BflConnectionError",
            "BflError",
            "BflInsufficientCreditsError",
            "BflModerationError",
            "BflRateLimitError",
            "BflTaskError",
            "BflTimeoutError",
            "BflValidationError",
            "FAILED_STATUSES",
            "FinetunesApi",
            "MODELS",
            "MODEL_IDS",
            "MODERATED_STATUSES",
            "PENDING_STATUSES",
            "REGION_BASE_URLS",
            "VERSION",
            "WEBHOOK_SECRET_HEADER",
            "default",
            "extensionFor",
            "isModelId",
            "moderationReasons",
            "parseWebhookPayload",
            "verifyWebhookSecret",
        ]);
    });

    it("sets error names to the class name", () => {
        expect(new sdk.BflValidationError("m", 422, null, { method: "GET", url: "u" }, []).name).toBe("BflValidationError");
        expect(new sdk.BflTimeoutError("t")).toBeInstanceOf(sdk.BflError);
    });
});

describe("types", () => {
    it("types model inputs from the OpenAPI specification", () => {
        expectTypeOf<ModelInput<"flux-2-pro">>().toHaveProperty("input_image_8");
        expectTypeOf<ModelInput<"flux-2-klein-4b">>().not.toHaveProperty("input_image_5");
        expectTypeOf<ModelInput<"flux-3-video">["mode"]>().toEqualTypeOf<"t2v" | "i2v" | "v2v" | "draft_enhance">();
        expectTypeOf<ModelInput<"flux-pro-1.1-ultra-finetuned">["finetune_id"]>().toEqualTypeOf<string>();
        expectTypeOf<ModelInput<"flux-2-klein-9b-kv-finetuned">["finetune_id"]>().toEqualTypeOf<string>();
        expectTypeOf<ModelInput<"flux-2-klein-base-4b-finetuned">>().toHaveProperty("steps");
        expectTypeOf<ModelInput<"flux-2-klein-4b-finetuned">>().not.toHaveProperty("steps");
        expectTypeOf<ReadyResult["status"]>().toEqualTypeOf<"Ready">();
        expectTypeOf<sdk.BflClient["submit"]>().returns.resolves.toEqualTypeOf<SubmitResponse>();
    });

    it("rejects invalid inputs at compile time", () => {
        const client = new sdk.BflClient({ apiKey: "k", fetch: async () => new Response("{}") });
        const typeOnly = () => {
            // @ts-expect-error prompt is required for FLUX.2
            void client.submit("flux-2-pro", { width: 1024 });
            // @ts-expect-error output_format must be a known format
            void client.submit("flux-2-pro", { prompt: "x", output_format: "gif" });
            // @ts-expect-error unknown model
            void client.submit("flux-pro-1.0-canny", { prompt: "x" });
            // @ts-expect-error finetune_id is required for LoRA endpoints
            void client.submit("flux-2-klein-9b-finetuned", { prompt: "x" });
        };
        expect(typeOnly).toBeTypeOf("function");
    });
});
