import type { Schemas } from "./types.js";

/** Fields shared by all LoRA (finetune) endpoints of FLUX.2 [klein]. */
interface FinetuneFields {
    /**
     * Name of a LoRA uploaded in the BFL Dashboard (Customization → Finetunes).
     * For a LoRA shared with your organization use `{owner_org_id}/{name}`.
     */
    finetune_id: string;
    /** How strongly the LoRA is applied, 0 to 2. Default: 1.0. */
    finetune_strength?: number;
}

/**
 * Request body of the FLUX.2 [klein] `-finetuned` endpoints (public beta).
 * Not part of the OpenAPI specification yet; modelled after the documentation and the live API.
 */
export type Flux2KleinFinetunedInputs = Schemas["Flux2KleinInputs"] & FinetuneFields;

/** Request body of the FLUX.2 [klein] Base `-finetuned` endpoints (public beta), which also accept `guidance` and `steps`. */
export type Flux2KleinBaseFinetunedInputs = Flux2KleinFinetunedInputs & {
    /** Guidance scale, 1.5 to 10. */
    guidance?: number;
    /** Number of inference steps, 1 to 50. */
    steps?: number;
};

/**
 * Maps every model / tool endpoint (path below `/v1/`) to its request body type.
 * Types are generated from the official BFL OpenAPI specification.
 */
export interface ModelInputs {
    "flux-2-pro": Schemas["Flux2Inputs"];
    "flux-2-pro-preview": Schemas["Flux2Inputs"];
    "flux-2-max": Schemas["Flux2Inputs"];
    "flux-2-flex": Schemas["Flux2FlexInputs"];
    "flux-2-klein-4b": Schemas["Flux2KleinInputs"];
    "flux-2-klein-9b": Schemas["Flux2KleinInputs"];
    "flux-2-klein-9b-preview": Schemas["Flux2KleinInputs"];
    "flux-2-klein-4b-finetuned": Flux2KleinFinetunedInputs;
    "flux-2-klein-9b-finetuned": Flux2KleinFinetunedInputs;
    "flux-2-klein-9b-kv-finetuned": Flux2KleinFinetunedInputs;
    "flux-2-klein-9b-kv-bf16-finetuned": Flux2KleinFinetunedInputs;
    "flux-2-klein-base-4b-finetuned": Flux2KleinBaseFinetunedInputs;
    "flux-2-klein-base-9b-finetuned": Flux2KleinBaseFinetunedInputs;
    "flux-3-image": Schemas["Flux3ImageInputs"];
    "flux-3-image-klein": Schemas["Flux3ImageKleinInputs"];
    "flux-3.1-image": Schemas["Flux31ImageInputs"];
    "flux-kontext-pro": Schemas["FluxKontextProInputs"];
    "flux-kontext-max": Schemas["FluxKontextProInputs"];
    "flux-pro-1.1": Schemas["FluxPro11Inputs"];
    "flux-pro-1.1-ultra": Schemas["FluxUltraInput"];
    "flux-pro-1.1-ultra-finetuned": Schemas["FinetuneFluxUltraInput"];
    "flux-dev": Schemas["FluxDevInputs"];
    "flux-pro-1.0-fill": Schemas["FluxProFillInputs"];
    "flux-pro-1.0-expand": Schemas["FluxProExpandInputs"];
    "flux-tools/erase-v1": Schemas["Flux2EraseInputs"];
    "flux-tools/deblur-v1": Schemas["Flux2DeblurInputs"];
    "flux-tools/outpainting-v1": Schemas["FluxOutpaintingInputs"];
    "flux-tools/vto-v1": Schemas["Flux2KleinTryonInputs"];
    "flux-tools/vto-v2": Schemas["Flux2KleinTryonInputs"];
    "flux-3-video": Schemas["Flux3VideoInputsBody"];
    "flux-3.1-video": Schemas["Flux31VideoInputs"];
    "flux-tools/video-edit-v1": Schemas["Flux3VideoVE2VNamedInputs"];
    "flux-tools/video-upscale-v1": Schemas["Flux3VideoUpscaleInputs"];
}

/** Identifier of a model or tool endpoint, e.g. `flux-2-pro` or `flux-tools/erase-v1`. */
export type ModelId = keyof ModelInputs;

/** Request body type of a model. */
export type ModelInput<M extends ModelId> = ModelInputs[M];

/**
 * Describes which request fields take media (URL or base64) so tools such as a CLI
 * can map a list of files onto the right fields.
 *
 * - `numbered`: `field`, `field_2`, `field_3`, ... up to `max` entries.
 * - `list`: one array field with up to `max` entries.
 * - `fields`: one entry per listed field, in order.
 */
export type MediaInputSpec =
    | { style: "numbered"; field: string; max: number; media: "image" }
    | { style: "list"; field: string; max: number; media: "image" }
    | { style: "fields"; fields: readonly string[]; media: "image" | "video" };

export interface ModelInfo {
    id: ModelId;
    /** Human-readable name. */
    name: string;
    /** Kind of output. */
    output: "image" | "video";
    /** Model family, useful for grouping. */
    family: "FLUX.2" | "FLUX 3" | "FLUX.1 Kontext" | "FLUX1.1" | "FLUX.1" | "FLUX Tools";
    /** Short description. */
    description: string;
    /** Whether `prompt` is required by the endpoint. */
    promptRequired: boolean;
    /** Whether the endpoint accepts `webhook_url` / `webhook_secret`. */
    supportsWebhook: boolean;
    /** Media input fields, if any. */
    mediaInput?: MediaInputSpec;
    /** The endpoint is in public beta: parameters, pricing and names may still change. */
    beta?: boolean;
    /** The endpoint needs a `finetune_id`. */
    requiresFinetuneId?: boolean;
}

const numbered = (max: number): MediaInputSpec => ({ style: "numbered", field: "input_image", max, media: "image" });
const list = (field: string, max: number): MediaInputSpec => ({ style: "list", field, max, media: "image" });
const fields = (media: "image" | "video", ...names: string[]): MediaInputSpec => ({ style: "fields", fields: names, media });

/** Metadata of every supported model and tool endpoint. */
export const MODELS: { readonly [M in ModelId]: ModelInfo & { id: M } } = {
    "flux-2-pro": {
        id: "flux-2-pro", name: "FLUX.2 [pro]", output: "image", family: "FLUX.2",
        description: "Recommended default for text-to-image and image editing (up to 8 references).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(8),
    },
    "flux-2-pro-preview": {
        id: "flux-2-pro-preview", name: "FLUX.2 [pro] (preview)", output: "image", family: "FLUX.2",
        description: "Preview endpoint where the latest FLUX.2 [pro] improvements land first.",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(8),
    },
    "flux-2-max": {
        id: "flux-2-max", name: "FLUX.2 [max]", output: "image", family: "FLUX.2",
        description: "Highest quality FLUX.2 model with the strongest editing consistency.",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(8),
    },
    "flux-2-flex": {
        id: "flux-2-flex", name: "FLUX.2 [flex]", output: "image", family: "FLUX.2",
        description: "Typography and small details, with adjustable steps and guidance.",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(8),
    },
    "flux-2-klein-4b": {
        id: "flux-2-klein-4b", name: "FLUX.2 [klein] 4B", output: "image", family: "FLUX.2",
        description: "Fastest, most lightweight FLUX.2 model (up to 4 references).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4),
    },
    "flux-2-klein-9b": {
        id: "flux-2-klein-9b", name: "FLUX.2 [klein] 9B", output: "image", family: "FLUX.2",
        description: "Sub-second inference balancing quality and speed (up to 4 references).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4),
    },
    "flux-2-klein-9b-preview": {
        id: "flux-2-klein-9b-preview", name: "FLUX.2 [klein] 9B (preview)", output: "image", family: "FLUX.2",
        description: "Preview endpoint of FLUX.2 [klein] 9B.",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4),
    },
    "flux-2-klein-4b-finetuned": {
        id: "flux-2-klein-4b-finetuned", name: "FLUX.2 [klein] 4B with LoRA", output: "image", family: "FLUX.2",
        description: "Your own LoRA on FLUX.2 [klein] 4B (FP8, public beta).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4), beta: true, requiresFinetuneId: true,
    },
    "flux-2-klein-9b-finetuned": {
        id: "flux-2-klein-9b-finetuned", name: "FLUX.2 [klein] 9B with LoRA", output: "image", family: "FLUX.2",
        description: "Your own LoRA on FLUX.2 [klein] 9B (FP8, public beta).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4), beta: true, requiresFinetuneId: true,
    },
    "flux-2-klein-9b-kv-finetuned": {
        id: "flux-2-klein-9b-kv-finetuned", name: "FLUX.2 [klein] 9B KV with LoRA", output: "image", family: "FLUX.2",
        description: "Your own LoRA on FLUX.2 [klein] 9B, KV-cached (FP8, public beta).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4), beta: true, requiresFinetuneId: true,
    },
    "flux-2-klein-9b-kv-bf16-finetuned": {
        id: "flux-2-klein-9b-kv-bf16-finetuned", name: "FLUX.2 [klein] 9B KV BF16 with LoRA", output: "image", family: "FLUX.2",
        description: "Your own LoRA on FLUX.2 [klein] 9B, KV-cached (BF16, public beta).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4), beta: true, requiresFinetuneId: true,
    },
    "flux-2-klein-base-4b-finetuned": {
        id: "flux-2-klein-base-4b-finetuned", name: "FLUX.2 [klein] Base 4B with LoRA", output: "image", family: "FLUX.2",
        description: "Your own LoRA on FLUX.2 [klein] Base 4B with guidance and steps (FP8, public beta).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4), beta: true, requiresFinetuneId: true,
    },
    "flux-2-klein-base-9b-finetuned": {
        id: "flux-2-klein-base-9b-finetuned", name: "FLUX.2 [klein] Base 9B with LoRA", output: "image", family: "FLUX.2",
        description: "Your own LoRA on FLUX.2 [klein] Base 9B with guidance and steps (FP8, public beta).",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4), beta: true, requiresFinetuneId: true,
    },
    "flux-3-image": {
        id: "flux-3-image", name: "FLUX 3 Image", output: "image", family: "FLUX 3",
        description: "Text-to-image and editing with up to 10 reference images and optional grounding.",
        promptRequired: true, supportsWebhook: false, mediaInput: list("images", 10),
    },
    "flux-3-image-klein": {
        id: "flux-3-image-klein", name: "FLUX 3 Image Klein", output: "image", family: "FLUX 3",
        description: "Fast FLUX 3 text-to-image and editing with up to 10 reference images.",
        promptRequired: true, supportsWebhook: false, mediaInput: list("images", 10),
    },
    "flux-3.1-image": {
        id: "flux-3.1-image", name: "FLUX 3.1 Image", output: "image", family: "FLUX 3",
        description: "Up to 16 MP, fast/quality modes, masks, bounding boxes and up to 10 references.",
        promptRequired: true, supportsWebhook: true, mediaInput: list("images", 10),
    },
    "flux-kontext-pro": {
        id: "flux-kontext-pro", name: "FLUX.1 Kontext [pro]", output: "image", family: "FLUX.1 Kontext",
        description: "Context-aware image generation and editing.",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4),
    },
    "flux-kontext-max": {
        id: "flux-kontext-max", name: "FLUX.1 Kontext [max]", output: "image", family: "FLUX.1 Kontext",
        description: "Kontext with maximum quality and typography.",
        promptRequired: true, supportsWebhook: true, mediaInput: numbered(4),
    },
    "flux-pro-1.1": {
        id: "flux-pro-1.1", name: "FLUX1.1 [pro]", output: "image", family: "FLUX1.1",
        description: "Fast and reliable text-to-image with optional image prompt (Redux).",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image_prompt"),
    },
    "flux-pro-1.1-ultra": {
        id: "flux-pro-1.1-ultra", name: "FLUX1.1 [pro] Ultra", output: "image", family: "FLUX1.1",
        description: "Up to 4 MP images, optional raw mode and image prompt.",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image_prompt"),
    },
    "flux-pro-1.1-ultra-finetuned": {
        id: "flux-pro-1.1-ultra-finetuned", name: "FLUX1.1 [pro] Ultra Finetuned", output: "image", family: "FLUX1.1",
        description: "FLUX1.1 [pro] Ultra with a finetune of the former Finetuning API (finetune_id).",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image_prompt"), requiresFinetuneId: true,
    },
    "flux-dev": {
        id: "flux-dev", name: "FLUX.1 [dev]", output: "image", family: "FLUX.1",
        description: "FLUX.1 [dev] text-to-image.",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image_prompt"),
    },
    "flux-pro-1.0-fill": {
        id: "flux-pro-1.0-fill", name: "FLUX.1 Fill [pro]", output: "image", family: "FLUX.1",
        description: "Inpainting: image plus black/white mask.",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image", "mask"),
    },
    "flux-pro-1.0-expand": {
        id: "flux-pro-1.0-expand", name: "FLUX.1 Expand [pro]", output: "image", family: "FLUX.1",
        description: "Outpainting by a number of pixels per side.",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image"),
    },
    "flux-tools/erase-v1": {
        id: "flux-tools/erase-v1", name: "FLUX Erase", output: "image", family: "FLUX Tools",
        description: "Remove objects marked white in a mask.",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image", "mask"),
    },
    "flux-tools/deblur-v1": {
        id: "flux-tools/deblur-v1", name: "FLUX Deblur", output: "image", family: "FLUX Tools",
        description: "Remove blur from an image.",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("image", "image"),
    },
    "flux-tools/outpainting-v1": {
        id: "flux-tools/outpainting-v1", name: "FLUX Outpainting", output: "image", family: "FLUX Tools",
        description: "Place an image on a larger canvas and generate the surroundings.",
        promptRequired: false, supportsWebhook: false, mediaInput: fields("image", "input_image"),
    },
    "flux-tools/vto-v1": {
        id: "flux-tools/vto-v1", name: "FLUX Virtual Try-On v1", output: "image", family: "FLUX Tools",
        description: "Dress a person image in one or more garments.",
        promptRequired: true, supportsWebhook: true, mediaInput: fields("image", "person", "garment"),
    },
    "flux-tools/vto-v2": {
        id: "flux-tools/vto-v2", name: "FLUX Virtual Try-On v2", output: "image", family: "FLUX Tools",
        description: "Dress a person image in one or more garments (v2).",
        promptRequired: true, supportsWebhook: true, mediaInput: fields("image", "person", "garment"),
    },
    "flux-3-video": {
        id: "flux-3-video", name: "FLUX 3 Video", output: "video", family: "FLUX 3",
        description: "Video with synchronized audio: modes t2v, i2v (keyframes), v2v and draft_enhance.",
        promptRequired: true, supportsWebhook: false, mediaInput: list("keyframes", 10),
    },
    "flux-3.1-video": {
        id: "flux-3.1-video", name: "FLUX 3.1 Video", output: "video", family: "FLUX 3",
        description: "Text/image/reference-to-video with synchronized audio (start_frame or references).",
        promptRequired: true, supportsWebhook: true, mediaInput: fields("image", "start_frame"),
    },
    "flux-tools/video-edit-v1": {
        id: "flux-tools/video-edit-v1", name: "FLUX Video Edit", output: "video", family: "FLUX Tools",
        description: "Edit an existing clip with an instruction.",
        promptRequired: true, supportsWebhook: false, mediaInput: fields("video", "video"),
    },
    "flux-tools/video-upscale-v1": {
        id: "flux-tools/video-upscale-v1", name: "FLUX Video Upscale", output: "video", family: "FLUX Tools",
        description: "1.5x to 3x super-resolution of a clip.",
        promptRequired: false, supportsWebhook: true, mediaInput: fields("video", "input_video"),
    },
};

/** All supported model ids. */
export const MODEL_IDS = Object.keys(MODELS) as ModelId[];

/** Type guard for model ids. */
export function isModelId(value: unknown): value is ModelId {
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(MODELS, value);
}
