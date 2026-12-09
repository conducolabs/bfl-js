import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isModelId, MODEL_IDS, MODELS } from "../src/index.js";

interface OpenApiSchema {
    properties?: Record<string, unknown>;
    required?: string[];
    oneOf?: Array<{ $ref: string }>;
    $ref?: string;
}

interface OpenApi {
    paths: Record<string, Record<string, { tags?: string[]; requestBody?: { content: Record<string, { schema: OpenApiSchema }> } }>>;
    components: { schemas: Record<string, OpenApiSchema> };
}

const spec = JSON.parse(readFileSync(new URL("../openapi/openapi.json", import.meta.url), "utf8")) as OpenApi;

const resolve = (schema: OpenApiSchema): OpenApiSchema[] => {
    if (schema.$ref) return resolve(spec.components.schemas[schema.$ref.split("/").pop()!]!);
    if (schema.oneOf) return schema.oneOf.flatMap(resolve);
    return [schema];
};

const modelEndpoints = Object.entries(spec.paths)
    .filter(([, ops]) => ops.post?.tags?.includes("Models"))
    .map(([path, ops]) => ({ id: path.replace(/^\/v1\//, ""), schemas: resolve(ops.post!.requestBody!.content["application/json"]!.schema) }));

describe("model registry", () => {
    const betaIds = MODEL_IDS.filter((id) => MODELS[id].beta);

    it("covers every model endpoint of the OpenAPI specification", () => {
        const specIds = modelEndpoints.map((endpoint) => endpoint.id);
        expect(MODEL_IDS.filter((id) => !MODELS[id].beta).sort()).toEqual([...specIds].sort());
    });

    it("lists the documented FLUX.2 [klein] LoRA beta endpoints, which are not in the specification yet", () => {
        // When BFL adds them to the specification, switch their types to the generated schemas and drop `beta`.
        expect(betaIds).toEqual([
            "flux-2-klein-4b-finetuned",
            "flux-2-klein-9b-finetuned",
            "flux-2-klein-9b-kv-finetuned",
            "flux-2-klein-9b-kv-bf16-finetuned",
            "flux-2-klein-base-4b-finetuned",
            "flux-2-klein-base-9b-finetuned",
        ]);
        const specIds = new Set(modelEndpoints.map((endpoint) => endpoint.id));
        for (const id of betaIds) {
            expect(specIds.has(id)).toBe(false);
            expect(MODELS[id]).toMatchObject({ family: "FLUX.2", promptRequired: true, requiresFinetuneId: true, supportsWebhook: true });
            expect(MODELS[id].mediaInput).toEqual({ style: "numbered", field: "input_image", max: 4, media: "image" });
        }
    });

    it.each(modelEndpoints)("$id metadata matches the specification", ({ id, schemas }) => {
        expect(isModelId(id)).toBe(true);
        const info = MODELS[id as keyof typeof MODELS];
        expect(info.id).toBe(id);

        const properties = new Set(schemas.flatMap((schema) => Object.keys(schema.properties ?? {})));
        expect(info.supportsWebhook).toBe(properties.has("webhook_url"));

        expect(Boolean(info.requiresFinetuneId)).toBe(schemas.some((schema) => schema.required?.includes("finetune_id")));

        // For union bodies (flux-3-video) the prompt is required by the main modes.
        expect(info.promptRequired).toBe(schemas.some((schema) => schema.required?.includes("prompt")));

        const media = info.mediaInput;
        if (media?.style === "fields") media.fields.forEach((field) => expect(properties).toContain(field));
        if (media?.style === "list") expect(properties).toContain(media.field);
        if (media?.style === "numbered") {
            expect(properties).toContain(media.field);
            for (let i = 2; i <= media.max; i++) expect(properties).toContain(`${media.field}_${i}`);
            expect(properties).not.toContain(`${media.field}_${media.max + 1}`);
        }
    });

    it("isModelId rejects other values", () => {
        expect(isModelId("flux-pro")).toBe(false);
        expect(isModelId("toString")).toBe(false);
        expect(isModelId(42)).toBe(false);
    });

    it("marks only endpoints that need a finetune_id", () => {
        expect(MODEL_IDS.filter((id) => MODELS[id].requiresFinetuneId)).toEqual([
            ...betaIds,
            "flux-pro-1.1-ultra-finetuned",
        ]);
    });

    it("classifies video endpoints", () => {
        expect(MODEL_IDS.filter((id) => MODELS[id].output === "video").sort()).toEqual([
            "flux-3-video",
            "flux-3.1-video",
            "flux-tools/video-edit-v1",
            "flux-tools/video-upscale-v1",
        ]);
    });
});
