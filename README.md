# bfl-js

Typed JavaScript/TypeScript SDK for the [Black Forest Labs](https://bfl.ai) API. It covers every image and video endpoint of the current API (FLUX.2, FLUX 3 / 3.1, FLUX.1 Kontext, FLUX1.1, Fill/Expand and the FLUX Tools), the FLUX.2 [klein] LoRA endpoints (public beta), polling, webhooks, downloads, credits and finetunes.

- **Complete and up to date**: request types are generated from the official OpenAPI specification, so a typo in a parameter name fails at compile time.
- **Polling built in**: `generate()` submits a task, follows the `polling_url`, handles every status and returns the result.
- **Robust**: typed errors, retries on rate limits and transient errors, timeouts and cancellation through `AbortSignal`.
- **No runtime dependencies**: uses the built-in `fetch` of Node.js 20+. Ships as ESM and CommonJS with type definitions.

> The SDK is meant for server-side code. Do not ship your API key to browsers.

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Authentication and regions](#authentication-and-regions)
- [Generating images](#generating-images)
- [Editing images](#editing-images)
- [Videos](#videos)
- [Submitting and polling manually](#submitting-and-polling-manually)
- [Webhooks](#webhooks)
- [Finetunes and LoRAs](#finetunes-and-loras)
- [Credits](#credits)
- [Error handling](#error-handling)
- [Client options](#client-options)
- [Supported models](#supported-models)
- [Endpoints not covered yet](#endpoints-not-covered-yet)
- [Migrating from 1.x](#migrating-from-1x)
- [Development](#development)

## Installation

```bash
npm install @conducolabs/bfl-js
```

Requires Node.js 20 or newer. Create an API key at [dashboard.bfl.ai](https://dashboard.bfl.ai) and add credits to your account.

## Quick start

```ts
import { writeFile } from "node:fs/promises";
import { BflClient } from "@conducolabs/bfl-js";

const client = new BflClient(); // reads the API key from BFL_API_KEY

const result = await client.generate("flux-2-pro", {
    prompt: "A lighthouse on a cliff at dusk, cinematic light",
    width: 1440,
    height: 816,
});

const file = await client.download(result);
await writeFile(`lighthouse.${file.extension}`, file.data);
```

CommonJS works as well:

```js
const { BflClient } = require("@conducolabs/bfl-js");
```

## Authentication and regions

```ts
const client = new BflClient({
    apiKey: process.env.BFL_API_KEY, // optional, BFL_API_KEY is the default
    region: "eu",                    // "global" (default), "eu" or "us"
});
```

| Region   | Base URL                | Use case                                       |
| -------- | ----------------------- | ---------------------------------------------- |
| `global` | `https://api.bfl.ai`    | Default. Routes across all clusters with failover. |
| `eu`     | `https://api.eu.bfl.ai` | Processing within the EU (GDPR).               |
| `us`     | `https://api.us.bfl.ai` | Processing within the US.                      |

With `baseUrl` you can route requests through your own proxy instead.

## Generating images

`generate(model, input, options?)` submits a task, waits until it is `Ready` and returns the result. `result.result.sample` holds a signed download URL. **These URLs expire after a short time (minutes for images), so download the file right away.**

```ts
const result = await client.generate(
    "flux-2-pro",
    { prompt: "Isometric illustration of a tiny bakery", width: 1024, height: 1024, seed: 42, output_format: "png" },
    {
        timeoutMs: 120_000,                                   // give up after 2 minutes (default: 15 minutes)
        onProgress: (update) => console.log(update.status),   // Pending → Generating → Ready
    },
);

console.log(result.result.sample, result.result.seed, result.cost);
```

The second argument is typed per model. Your editor shows every parameter with its description, and invalid values (for example `output_format: "gif"` or a missing `prompt`) are compile errors.

```ts
await client.generate("flux-3.1-image", { prompt: "Concert poster, bold type", resolution: "4k", mode: "quality" });
await client.generate("flux-pro-1.1-ultra", { prompt: "Alpine lake at sunrise", aspect_ratio: "21:9", raw: true });
await client.generate("flux-2-flex", { prompt: 'A sign that says "OPEN"', steps: 50, guidance: 5 });
```

### Downloading results

```ts
const file = await client.download(result);    // or client.download(result.result.sample)
file.data;         // Uint8Array
file.contentType;  // "image/jpeg"
file.extension;    // "jpg"
```

## Editing images

Media inputs accept an `http(s)` URL or a base64 string. URLs are the simplest option because the API fetches them itself.

```ts
import { readFile } from "node:fs/promises";

const photo = (await readFile("photo.jpg")).toString("base64");

// FLUX.2: up to 8 references (klein: 4) as input_image, input_image_2, ...
await client.generate("flux-2-pro", {
    prompt: "The person from image 1 wearing the jacket from image 2",
    input_image: photo,
    input_image_2: "https://example.com/jacket.jpg",
});

// FLUX 3 / 3.1 Image: an array of up to 10 images
await client.generate("flux-3.1-image", { prompt: "Make it snow", images: [photo] });

// Inpainting with a mask (white = change, black = keep)
await client.generate("flux-pro-1.0-fill", { prompt: "A red front door", image: photo, mask: maskBase64 });

// FLUX Tools
await client.generate("flux-tools/erase-v1", { image: photo, mask: maskBase64 });
await client.generate("flux-tools/vto-v2", { prompt: "Studio photo", person: photo, garment: "https://example.com/dress.png" });
```

## Videos

Videos take several minutes. Increase the timeout, or use [webhooks](#webhooks).

```ts
// Text to video with synchronized audio
const video = await client.generate(
    "flux-3-video",
    { mode: "t2v", prompt: "Waves rolling onto a beach at sunrise", duration: 8, resolution: "fhd" },
    { timeoutMs: 30 * 60_000, maxPollIntervalMs: 10_000 },
);

// Image to video: the images become keyframes
await client.generate("flux-3-video", { mode: "i2v", prompt: "The camera slowly pushes in", keyframes: [startFrameUrl] });

// FLUX 3.1 Video with a start frame or up to 8 references
await client.generate("flux-3.1-video", { prompt: "A paper boat drifting", start_frame: startFrameUrl });

// Edit or upscale an existing clip
await client.generate("flux-tools/video-edit-v1", { video: clipUrl, prompt: "Remove the orange bucket" });
await client.generate("flux-tools/video-upscale-v1", { input_video: clipUrl, upscale_factor: 2 });

const file = await client.download(video); // file.extension === "mp4"
```

## Submitting and polling manually

`generate()` combines `submit()` and `waitForResult()`. Use them separately to store the task id or to poll from another process.

```ts
const task = await client.submit("flux-2-klein-9b", { prompt: "A cat in a spacesuit" });
// { id, polling_url, cost, input_mp, output_mp }

const status = await client.getResult(task);       // one poll
const result = await client.waitForResult(task);   // poll until Ready
```

- Pass the submit response (not only the id): requests to the global and regional endpoints **must** be polled through the returned `polling_url`.
- `waitForResult()` polls with a growing interval (1 s up to 5 s, configurable via `pollIntervalMs` and `maxPollIntervalMs`) and throws when the task is moderated, fails or times out.
- A task can be briefly unknown (`Task not found`) right after submitting. `waitForResult()` keeps polling during a short grace period (`notFoundGraceMs`, default 15 s).
- Task statuses: `Pending`, `Reasoning`, `Generating` (running) · `Ready` · `Request Moderated`, `Content Moderated` · `Error`, `Task not found`, `No Card Generated`.

## Webhooks

For production workloads, let BFL call your server instead of polling. Endpoints that support webhooks accept `webhook_url` and `webhook_secret` (see [Supported models](#supported-models)).

```ts
const task = await client.submit("flux-2-pro", {
    prompt: "A lighthouse at dusk",
    webhook_url: "https://example.com/bfl/webhook",
    webhook_secret: process.env.BFL_WEBHOOK_SECRET,
});
// { id, status: "processing", webhook_url }
```

BFL sends the finished result to your URL, with the same shape as a `get_result` response, and puts your secret in the `X-Webhook-Secret` header:

```ts
import express from "express";
import { BflClient, parseWebhookPayload, verifyWebhookSecret } from "@conducolabs/bfl-js";

const client = new BflClient();
const app = express();

app.post("/bfl/webhook", express.text({ type: "*/*" }), async (req, res) => {
    if (!verifyWebhookSecret(req.headers, process.env.BFL_WEBHOOK_SECRET!)) {
        return res.sendStatus(401);
    }
    const payload = parseWebhookPayload(req.body);
    res.sendStatus(200);

    if (payload.status === "Ready") {
        const file = await client.download(payload);
        // store file.data ...
    }
});
```

`verifyWebhookSecret` compares in constant time and accepts Fetch `Headers`, Node.js header objects and plain objects.

## Finetunes and LoRAs

### FLUX.2 [klein] LoRAs (public beta)

Run your own LoRAs on FLUX.2 [klein]:

1. Train a LoRA against a FLUX.2 [klein] Base model with the tool of your choice, for example [AI-Toolkit](https://github.com/ostris/ai-toolkit) or Diffusers (see the [training guide](https://docs.bfl.ai/flux_2/flux2_klein_training)).
2. Upload the `.safetensors` file in the [BFL Dashboard](https://dashboard.bfl.ai) under **Customization → Finetunes**. Choose the base model and precision. The name you choose becomes your `finetune_id`.
3. Call the `-finetuned` endpoint that matches the base model and precision:

| Endpoint | Base model | Precision |
| --- | --- | --- |
| `flux-2-klein-4b-finetuned` | FLUX.2 [klein] 4B | FP8 |
| `flux-2-klein-9b-finetuned` | FLUX.2 [klein] 9B | FP8 |
| `flux-2-klein-9b-kv-finetuned` | FLUX.2 [klein] 9B (KV-cached) | FP8 |
| `flux-2-klein-9b-kv-bf16-finetuned` | FLUX.2 [klein] 9B (KV-cached) | BF16 |
| `flux-2-klein-base-4b-finetuned` | FLUX.2 [klein] Base 4B | FP8 |
| `flux-2-klein-base-9b-finetuned` | FLUX.2 [klein] Base 9B | FP8 |

```ts
const result = await client.generate("flux-2-klein-9b-kv-finetuned", {
    finetune_id: "my-portrait-lora",          // a LoRA shared with you: "<owner-org-id>/<name>"
    finetune_strength: 1.0,                   // 0 to 2, default 1.0
    prompt: "A portrait of ohwx in a sunlit studio, soft key light", // include the trigger phrase
    width: 1024,
    height: 1024,
});
```

The request accepts every parameter of the base endpoint (`input_image` … `input_image_4`, `seed`, `output_format`, …). The Base variants also accept `guidance` (1.5–10) and `steps` (1–50). Only one LoRA can be used per request, and its base model must match the endpoint; otherwise the API answers with `Finetune not found or not ready` (`BflValidationError`).

> These endpoints are in public beta and not part of the BFL OpenAPI specification yet. Their types follow the documentation and the behaviour of the live API. Parameters, pricing and endpoint names may still change.

### Finetunes of the former Finetuning API

BFL retired the FLUX.1 Finetuning API (training through the API) in October 2025. Finetunes created with it can still be used with FLUX1.1 [pro] Ultra:

```ts
await client.generate("flux-pro-1.1-ultra-finetuned", {
    finetune_id: "my-finetune",
    finetune_strength: 1.2,
    prompt: "TOK standing on a mountain top",
});
```

### Managing finetunes

```ts
const { finetunes } = await client.finetunes.list();   // finetune ids of your account
const details = await client.finetunes.get(finetunes[0]); // training parameters and metadata
await client.finetunes.delete("my-old-finetune");
```

Uploading, sharing with other organizations and editing LoRAs is done in the Dashboard; the API offers no endpoints for that.

## Credits

```ts
const { credits } = await client.credits();
```

## Error handling

All errors extend `BflError`.

| Error | When |
| --- | --- |
| `BflValidationError` | 400/422: invalid parameters. `error.issues` lists the fields, e.g. `body.width: Input should be greater than or equal to 64`. |
| `BflAuthenticationError` | 401/403: missing, invalid or unauthorized API key. |
| `BflInsufficientCreditsError` | 402: not enough credits. |
| `BflRateLimitError` | 429 after all retries. `error.retryAfterMs` holds the suggested wait time. |
| `BflApiError` | Any other HTTP error. All HTTP errors expose `status`, `body` and `request`. |
| `BflConnectionError` | Network failure (DNS, TLS, connection reset, ...). |
| `BflTimeoutError` | A request or `waitForResult()` took too long. |
| `BflModerationError` | The task was moderated. `error.reasons` lists the categories, e.g. `["Violence"]`. |
| `BflTaskError` | The task ended with `Error`, `Task not found` or `No Card Generated`. `error.result` holds the full response. |

```ts
import { BflModerationError, BflRateLimitError, BflValidationError } from "@conducolabs/bfl-js";

try {
    await client.generate("flux-2-pro", { prompt });
} catch (error) {
    if (error instanceof BflModerationError) console.warn("Moderated:", error.reasons);
    else if (error instanceof BflValidationError) console.error(error.issues);
    else if (error instanceof BflRateLimitError) console.error("Too many concurrent tasks");
    else throw error;
}
```

### Retries

Rate limits (429) are retried for every request, using `Retry-After` when present. Transient errors (502, 503, 504 and connection errors) are retried only for requests that are safe to repeat (polling, downloads, credits). **Submitting a task is never retried after a server or network error**, so a task is never submitted, and charged, twice.

### Cancellation

Every method accepts an `AbortSignal`:

```ts
const controller = new AbortController();
setTimeout(() => controller.abort(), 10_000);
await client.generate("flux-2-pro", { prompt: "..." }, { signal: controller.signal });
```

## Client options

| Option | Default | Description |
| --- | --- | --- |
| `apiKey` | `process.env.BFL_API_KEY` | Your API key. |
| `region` | `"global"` | `"global"`, `"eu"` or `"us"`. |
| `baseUrl` | from `region` | Custom base URL (for example a proxy). |
| `timeoutMs` | `60000` | Timeout per HTTP request. |
| `maxRetries` | `2` | Retries for rate limits and transient errors. |
| `retryBaseDelayMs` | `500` | Base delay of the exponential backoff. |
| `trustedHosts` | `[]` | Extra hosts allowed to receive the API key through a `polling_url`. |
| `headers` | `{}` | Extra headers for every API request. |
| `fetch` | global `fetch` | Custom fetch implementation. |

Behind an HTTP proxy, start Node.js with `NODE_USE_ENV_PROXY=1` (Node.js 22.21+ / 24.5+) so the built-in `fetch` honours `HTTPS_PROXY`, or pass a proxy-aware `fetch`.

## Supported models

`MODELS` contains this metadata at runtime (`MODELS["flux-2-pro"].supportsWebhook`, `.beta`, `.requiresFinetuneId`, ...), and `ModelInput<"flux-2-pro">` gives you the request type.

| Model id | Name | Output | Media inputs | Webhook |
| --- | --- | --- | --- | --- |
| `flux-2-pro` | FLUX.2 [pro] | image | `input_image` … `input_image_8` | ✓ |
| `flux-2-pro-preview` | FLUX.2 [pro] (preview) | image | `input_image` … `input_image_8` | ✓ |
| `flux-2-max` | FLUX.2 [max] | image | `input_image` … `input_image_8` | ✓ |
| `flux-2-flex` | FLUX.2 [flex] | image | `input_image` … `input_image_8` | ✓ |
| `flux-2-klein-4b` | FLUX.2 [klein] 4B | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-9b` | FLUX.2 [klein] 9B | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-9b-preview` | FLUX.2 [klein] 9B (preview) | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-4b-finetuned` | FLUX.2 [klein] 4B with LoRA (beta) | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-9b-finetuned` | FLUX.2 [klein] 9B with LoRA (beta) | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-9b-kv-finetuned` | FLUX.2 [klein] 9B KV with LoRA (beta) | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-9b-kv-bf16-finetuned` | FLUX.2 [klein] 9B KV BF16 with LoRA (beta) | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-base-4b-finetuned` | FLUX.2 [klein] Base 4B with LoRA (beta) | image | `input_image` … `input_image_4` | ✓ |
| `flux-2-klein-base-9b-finetuned` | FLUX.2 [klein] Base 9B with LoRA (beta) | image | `input_image` … `input_image_4` | ✓ |
| `flux-3-image` | FLUX 3 Image | image | `images` (max. 10) | – |
| `flux-3-image-klein` | FLUX 3 Image Klein | image | `images` (max. 10) | – |
| `flux-3.1-image` | FLUX 3.1 Image | image | `images` (max. 10) | ✓ |
| `flux-kontext-pro` | FLUX.1 Kontext [pro] | image | `input_image` … `input_image_4` | ✓ |
| `flux-kontext-max` | FLUX.1 Kontext [max] | image | `input_image` … `input_image_4` | ✓ |
| `flux-pro-1.1` | FLUX1.1 [pro] | image | `image_prompt` | ✓ |
| `flux-pro-1.1-ultra` | FLUX1.1 [pro] Ultra | image | `image_prompt` | ✓ |
| `flux-pro-1.1-ultra-finetuned` | FLUX1.1 [pro] Ultra Finetuned | image | `image_prompt` | ✓ |
| `flux-dev` | FLUX.1 [dev] | image | `image_prompt` | ✓ |
| `flux-pro-1.0-fill` | FLUX.1 Fill [pro] | image | `image`, `mask` | ✓ |
| `flux-pro-1.0-expand` | FLUX.1 Expand [pro] | image | `image` | ✓ |
| `flux-tools/erase-v1` | FLUX Erase | image | `image`, `mask` | ✓ |
| `flux-tools/deblur-v1` | FLUX Deblur | image | `image` | ✓ |
| `flux-tools/outpainting-v1` | FLUX Outpainting | image | `input_image` | – |
| `flux-tools/vto-v1` | FLUX Virtual Try-On v1 | image | `person`, `garment` | ✓ |
| `flux-tools/vto-v2` | FLUX Virtual Try-On v2 | image | `person`, `garment` | ✓ |
| `flux-3-video` | FLUX 3 Video | video | `keyframes` (max. 10) | – |
| `flux-3.1-video` | FLUX 3.1 Video | video | `start_frame` | ✓ |
| `flux-tools/video-edit-v1` | FLUX Video Edit | video | `video` | – |
| `flux-tools/video-upscale-v1` | FLUX Video Upscale | video | `input_video` | ✓ |

All parameters per model are documented in the [BFL API reference](https://docs.bfl.ai).

## Endpoints not covered yet

When BFL releases a new endpoint before this SDK is updated, submit to it directly. Polling, downloads and error handling work the same way:

```ts
const task = await client.submitCustom("flux-4-image", { prompt: "..." });
const result = await client.waitForResult(task);
```

## Migrating from 1.x

Version 2 is a rewrite for the current API. The main changes:

| 1.x | 2.x |
| --- | --- |
| `new Connector({ apiKey })` (default export) | `new BflClient({ apiKey })` (default and named export) |
| `new FluxPro11(connector).generateImage(prompt, options)` | `client.submit("flux-pro-1.1", { prompt, ...options })` or `client.generate(...)` |
| `connector.getStatus(id)` | `client.getResult(task)` / `client.waitForResult(task)` |
| `region: "us1"` | `region: "global" \| "eu" \| "us"` |
| `Finetune.create(...)` | removed: BFL retired the training API in October 2025. Train LoRAs yourself, upload them in the Dashboard and use the FLUX.2 [klein] `-finetuned` endpoints (beta). |
| `Finetune.getList()` / `getDetails()` / `deleteFinetune()` | `client.finetunes.list()` / `get()` / `delete()` |
| `FluxPro1`, `FluxPro1Finetuned`, `FluxPro11Finetuned.generateImage` (canny, depth, finetuned fill) | removed: these endpoints no longer exist. Use FLUX.2, Kontext, `flux-pro-1.0-fill` or the FLUX.2 [klein] `-finetuned` endpoints. |
| `FluxPro11Finetuned.generateUltraImage(prompt, id)` | `client.generate("flux-pro-1.1-ultra-finetuned", { finetune_id, prompt })` |
| Errors as plain `Error` with the message only | Typed errors with status, response body and validation details |

## Development

```bash
npm install
npm run typecheck
npm test                 # unit tests (mocked HTTP)
npm run test:coverage    # with coverage report and thresholds
npm run build            # ESM + CJS + type definitions in dist/
```

**Live tests** call the real API (one small FLUX.2 [klein] image, about 1.4 credits):

```bash
BFL_API_KEY=... npm run test:live
```

If your network only allows `api.bfl.ai`, set `BFL_LIVE_RESTRICTED_NETWORK=1`: the test then polls by task id and skips the download from the regional delivery hosts.

**Updating to a new API version**: `npm run update:openapi` downloads the current specification and regenerates the types in `src/generated/`. The test suite checks that the model registry in `src/models.ts` covers every model endpoint of the specification, so new endpoints show up as a failing test. The FLUX.2 [klein] LoRA endpoints are not in the specification yet and are marked as `beta` in the registry; once BFL adds them, the test asks you to switch them to the generated types.

## License

MIT © conduco labs
