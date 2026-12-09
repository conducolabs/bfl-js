/**
 * Smoke tests against the real BFL API. They are skipped unless BFL_LIVE_TESTS=1 and an API key
 * is available in BFL_API_KEY. One run generates a single small FLUX.2 [klein] 4B image
 * (a few cents) and otherwise only calls free endpoints.
 *
 *   BFL_API_KEY=... npm run test:live
 *
 * Polling URLs and result downloads point to regional cluster hosts (e.g. api.us7.bfl.ai,
 * delivery.us7.bfl.ai). In networks that only allow api.bfl.ai, set BFL_LIVE_RESTRICTED_NETWORK=1:
 * the test then polls by task id on the base URL and skips the download.
 */
import { describe, expect, it } from "vitest";
import { BflClient, BflValidationError } from "../src/index.js";

const enabled = process.env.BFL_LIVE_TESTS === "1" && Boolean(process.env.BFL_API_KEY);
const restrictedNetwork = process.env.BFL_LIVE_RESTRICTED_NETWORK === "1";

describe.skipIf(!enabled)("live API", () => {
    const client = enabled ? new BflClient({ baseUrl: process.env.BFL_BASE_URL }) : (undefined as unknown as BflClient);

    it("reads the credit balance", async () => {
        const { credits } = await client.credits();
        expect(typeof credits).toBe("number");
    });

    it("lists finetunes", async () => {
        const { finetunes } = await client.finetunes.list();
        expect(Array.isArray(finetunes)).toBe(true);
    });

    it("reports validation errors with field details", async () => {
        const error = await client.submit("flux-2-klein-4b", { prompt: "x", width: 10 }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(BflValidationError);
        expect((error as BflValidationError).issues.some((issue) => issue.loc.includes("width"))).toBe(true);
    });

    it("reports unknown tasks", async () => {
        const result = await client.getResult("00000000-0000-0000-0000-000000000000");
        expect(result.status).toBe("Task not found");
    });

    it("generates and downloads an image", async () => {
        const task = await client.submit("flux-2-klein-4b", {
            prompt: "A small red cube on a white table, studio photo",
            width: 512,
            height: 512,
            output_format: "png",
        });
        expect(task).toHaveProperty("polling_url");

        const result = await client.waitForResult(restrictedNetwork ? task.id : task, { timeoutMs: 120_000 });
        expect(result.status).toBe("Ready");
        expect(result.result.sample).toMatch(/^https:\/\//);
        if (restrictedNetwork) return;

        const file = await client.download(result);
        expect(file.data.byteLength).toBeGreaterThan(1000);
        expect(file.extension).toBe("png");
    }, 150_000);
});
