# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [2.0.0] - 2026-12-09

Complete rewrite for the current Black Forest Labs API. See the [migration guide](README.md#migrating-from-1x).

### Added

- `BflClient` with `submit()`, `getResult()`, `waitForResult()`, `generate()`, `download()`, `credits()` and `finetunes.list() / get() / delete()`.
- Support for all 27 model and tool endpoints of the current API specification: FLUX.2 ([pro], [max], [flex], [klein] 4B/9B and preview endpoints), FLUX 3 Image / Image Klein, FLUX 3.1 Image, FLUX.1 Kontext [pro]/[max], FLUX1.1 [pro] / Ultra / Ultra Finetuned, FLUX.1 [dev], Fill, Expand, FLUX Tools (erase, deblur, outpainting, virtual try-on v1/v2) and the video endpoints FLUX 3 Video, FLUX 3.1 Video, Video Edit and Video Upscale.
- FLUX.2 [klein] LoRA endpoints (public beta): `flux-2-klein-4b-finetuned`, `flux-2-klein-9b-finetuned`, `flux-2-klein-9b-kv-finetuned`, `flux-2-klein-9b-kv-bf16-finetuned`, `flux-2-klein-base-4b-finetuned` and `flux-2-klein-base-9b-finetuned` with `finetune_id` and `finetune_strength`. They are not in the specification yet; their types follow the documentation and the live API, and `MODELS[...].beta` marks them.
- Request types generated from the official OpenAPI specification (`ModelInput<"flux-2-pro">`), plus runtime model metadata in `MODELS`.
- Polling through the `polling_url` returned by the API, as required by the global and regional endpoints, with a growing interval, timeout, `AbortSignal` support and progress callback.
- Handling of every task status: `Pending`, `Reasoning`, `Generating`, `Ready`, `Request Moderated`, `Content Moderated`, `Error`, `Task not found` and `No Card Generated`, including a grace period for tasks that are not visible yet right after submitting.
- Regions `global` (`api.bfl.ai`), `eu` (`api.eu.bfl.ai`) and `us` (`api.us.bfl.ai`), and a custom `baseUrl`.
- Webhook support: `webhook_url` / `webhook_secret` in the request types, `verifyWebhookSecret()` (constant-time check of `X-Webhook-Secret`) and `parseWebhookPayload()`.
- Typed errors: `BflValidationError` (with field details), `BflAuthenticationError`, `BflInsufficientCreditsError`, `BflRateLimitError`, `BflApiError`, `BflConnectionError`, `BflTimeoutError`, `BflTaskError` and `BflModerationError` (with moderation reasons).
- Automatic retries on rate limits (honouring `Retry-After`) and, for requests that are safe to repeat, on transient server and network errors.
- `submitCustom()` for endpoints released after this version.
- `download()` that returns the file data, content type and a suitable file extension.
- ESM and CommonJS builds with type definitions.
- Unit test suite with more than 220 tests and coverage thresholds, live smoke tests and a CI workflow.

### Changed

- **Breaking:** the default export is now `BflClient`; the per-model classes (`FluxDev1`, `FluxPro1`, `FluxPro11`, `FluxPro1Finetuned`, `FluxPro11Finetuned`, `Finetune`) were replaced by `client.submit(model, input)` and `client.generate(model, input)`.
- **Breaking:** `getStatus(id)` was replaced by `getResult(task)` and `waitForResult(task)`.
- **Breaking:** the region `us1` was replaced by `global`, `eu` and `us`.
- **Breaking:** requires Node.js 20 or newer.
- The API key is read from `BFL_API_KEY` when not passed explicitly.

### Removed

- **Breaking:** endpoints that no longer exist in the API: `flux-pro`, `flux-pro-1.0-canny`, `flux-pro-1.0-depth`, `flux-pro-finetuned`, `flux-pro-1.0-canny-finetuned`, `flux-pro-1.0-depth-finetuned` and `flux-pro-1.0-fill-finetuned`.
- **Breaking:** `Finetune.create()`, because BFL retired the training API (`finetune`) in October 2025. LoRAs are now trained outside the API, uploaded in the Dashboard and used through the FLUX.2 [klein] `-finetuned` endpoints.
- The dependency on axios. The SDK now has no runtime dependencies.
- Build output, test images and training data from the published package (9.4 MB → under 100 kB).

### Fixed

- Errors kept the HTTP status, response body and validation details instead of only "Request failed with status code …".
- Request parameters that were misspelled (`finetune_strengh`, `canny_low_thrshold`) or mistyped (`aspect_ratio` as number) can no longer occur because the types come from the specification.
- The depth endpoint with finetune was sent to the endpoint without finetune.
- Type definitions now resolve for consumers; previously they referenced global types that were not shipped.

### Security

- Removed axios 1.7.9 and its vulnerable transitive dependencies (form-data, follow-redirects), which were affected by numerous published advisories including SSRF, credential leakage, prototype pollution and denial of service.
- Endpoint names are validated before they are used in a URL.

## [1.0.4] - 2025-01-21

- Upload and download progress callbacks.

## [1.0.0] - 2025-01-18

- First release with FLUX.1 [dev], FLUX.1 [pro], FLUX1.1 [pro] / Ultra, the FLUX.1 tools and finetuning.
