# LLM Gateway

Minimal Node.js gateway that keeps provider API keys on the server side and exposes a narrow `/chat` API for clients.

See [API reference](./docs/api-reference.md) for the full request and response contract.

## What it includes

- `GET /health` health check
- `GET /providers` provider discovery
- `GET /providers/:provider/models` model discovery for a provider
- `POST /chat` chat endpoint for standard and streaming requests
- `OPTIONS /chat` CORS preflight handler
- server-side provider and model validation
- server-side input and output limits
- OpenAI Responses API integration
- OpenAI image input and image generation support
- opt-in OpenAI web search and reasoning controls
- Anthropic Messages API integration
- Gemini `generateContent` integration
- `previous_response_id` pass-through for multi-turn follow-ups on OpenAI
- `conversation_id` hashing into OpenAI `safety_identifier`
- tiny static web UI for local testing, including model discovery, session memory, opt-in web search, and citation display

## Local run

Requirements:

- Node.js `>=20`

1. Set the provider environment variables you plan to use:

   ```bash
   export OPENAI_API_KEY="sk-..."
   export ANTHROPIC_API_KEY="sk-ant-..."
   export GEMINI_API_KEY="..."
   ```

2. Optional configuration:

   ```bash
   export PORT="8080"
   export HOST="0.0.0.0"
   export DEFAULT_PROVIDER="openai"
   export OPENAI_DEFAULT_MODEL="gpt-5.6-luna"
   export OPENAI_ALLOWED_MODELS="gpt-6-luna,gpt-6-astra,gpt-5.6-sol,gpt-5.6-terra,gpt-5.6-luna,gpt-5.4-mini"
   export ANTHROPIC_DEFAULT_MODEL="claude-sonnet-5"
   export ANTHROPIC_ALLOWED_MODELS="claude-fable-5,claude-opus-5,claude-sonnet-5,claude-haiku-4-5-20251001"
   export GEMINI_DEFAULT_MODEL="gemini-2.5-flash"
   export GEMINI_ALLOWED_MODELS="gemini-2.5-flash"
   export ALLOWED_ORIGINS="https://your-app.example"
   export MAX_INPUT_CHARS="8000"
   export MAX_REQUEST_BYTES="26214400"
   export MAX_OUTPUT_TOKENS="2400"
   export OPENAI_API_BASE_URL="https://api.openai.com/v1"
   export ANTHROPIC_API_BASE_URL="https://api.anthropic.com/v1"
   export ANTHROPIC_API_VERSION="2023-06-01"
   export GEMINI_API_BASE_URL="https://generativelanguage.googleapis.com/v1beta"
   ```

Environment variable conventions:

- `DEFAULT_PROVIDER`: default provider when the request omits `provider`
- `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`: provider credentials
- `OPENAI_DEFAULT_MODEL`, `ANTHROPIC_DEFAULT_MODEL`, `GEMINI_DEFAULT_MODEL`: provider-specific fallback models
- `OPENAI_ALLOWED_MODELS`, `ANTHROPIC_ALLOWED_MODELS`, `GEMINI_ALLOWED_MODELS`: comma-separated per-provider allowlists
- `OPENAI_API_BASE_URL`, `ANTHROPIC_API_BASE_URL`, `GEMINI_API_BASE_URL`: optional provider base URL overrides
- `ANTHROPIC_API_VERSION`: optional Anthropic API version override
- `ALLOWED_ORIGINS`, `MAX_INPUT_CHARS`, `MAX_REQUEST_BYTES`, `MAX_OUTPUT_TOKENS`: gateway-level controls

The source-of-truth provider and model metadata lives in [`model-registry.js`](./model-registry.js). Environment allowlists can further restrict the active models exposed by the gateway, but cannot add models that are not in the registry.

`MAX_OUTPUT_TOKENS` defaults to `600` when omitted. It is a server-side cap passed to the upstream provider; it is not client-controlled. For web-search or reasoning requests that need a longer answer, use a larger deployment value such as `2400` or `3000`.

3. Start the server:

   ```bash
   npm start
   ```

   Development mode with auto-reload:

   ```bash
   npm run dev
   ```

   Syntax check only:

   ```bash
   npm run check
   ```

4. Open `http://localhost:8080`.

## Google Cloud setup

Install the Google Cloud CLI from the official guide:

- https://cloud.google.com/sdk/docs/install

Authenticate and select the project:

```bash
gcloud auth login
gcloud config set project YOUR_PROJECT_ID
gcloud config get-value project
```

If this is a fresh workstation, `gcloud init` is also fine instead of `gcloud auth login` plus `gcloud config set project`.

Enable the required APIs:

```bash
gcloud services enable run.googleapis.com
gcloud services enable cloudbuild.googleapis.com
gcloud services enable secretmanager.googleapis.com
```

Recommended deploy-time variables:

```bash
export PROJECT_ID="your-project-id"
export REGION="us-central1"
export SERVICE_NAME="llm-gateway"
export SERVICE_ACCOUNT_NAME="llm-gateway-sa"
export SERVICE_ACCOUNT_EMAIL="${SERVICE_ACCOUNT_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
```

## Endpoints

### `GET /health`

Returns:

```json
{
  "ok": true,
  "service": "llm-gateway"
}
```

### `GET /providers`

Returns the providers configured by the gateway and links to each provider's model list:

```json
{
  "providers": [
    {
      "id": "openai",
      "display_name": "OpenAI",
      "default_model": "gpt-5.6-luna",
      "models_url": "/providers/openai/models"
    },
    {
      "id": "anthropic",
      "display_name": "Anthropic",
      "default_model": "claude-sonnet-5",
      "models_url": "/providers/anthropic/models"
    },
    {
      "id": "gemini",
      "display_name": "Google Gemini",
      "default_model": "gemini-2.5-flash",
      "models_url": "/providers/gemini/models"
    }
  ]
}
```

### `GET /providers/:provider/models`

Returns the active models allowed by the gateway for the selected provider. The response includes model IDs, lifecycle status, limits, supported upstream endpoints, and gateway capabilities.

Clients should use the returned model `id` values exactly as provided. The list is filtered by the provider's environment allowlist, so it is the authoritative model picker for that gateway instance. OpenAI reasoning models also expose model-specific `reasoning.efforts`, `reasoning.modes`, and `reasoning.summaries` metadata.

Discovery reports registered and allowed providers/models; it does not verify provider credentials. A provider can appear in discovery while `POST /chat` still returns `500` if its server-side API key is not configured.

Example model entry:

```json
{
  "id": "gpt-5.4-mini",
  "display_name": "GPT-5.4 mini",
  "status": "active",
  "snapshot": "gpt-5.4-mini-2026-03-17",
  "capabilities": {
    "text_input": true,
    "image_input": true,
    "image_generation": true,
    "web_search": true,
    "streaming": true,
    "conversation_continuation": true
  },
  "reasoning": {
    "efforts": ["none", "low", "medium", "high", "xhigh"],
    "summaries": ["auto"]
  }
}
```

The registry includes OpenAI's `gpt-6-luna`, `gpt-6-astra`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, and retained `gpt-5.4-mini`; Anthropic's `claude-fable-5`, `claude-opus-5`, `claude-sonnet-5`, and retained `claude-haiku-4-5-20251001`; and the existing Gemini model.

### `POST /chat`

This is the only application API clients should call.

Request body:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "Summarize this document",
  "conversation_id": "user-123-session-456",
  "previous_response_id": "resp_abc123",
  "stream": false
}
```

Request fields:

- `message` optional string for text-only requests
- `input` optional string or structured OpenAI input array; use it for image inputs
- `message` and `input` are mutually exclusive
- `provider` optional string, defaults to `DEFAULT_PROVIDER`; supported values are `openai`, `anthropic`, and `gemini` (`google` is accepted as an alias for `gemini`)
- `model` optional string; defaults to the provider-specific default model and must be in that provider's allowlist
- `conversation_id` optional string; for OpenAI the server hashes it and sends it upstream as `safety_identifier`
- `previous_response_id` optional string; used only for OpenAI follow-up turns on the same Responses API thread
- `stream` optional boolean, defaults to `false`; currently supported only for OpenAI models in the registry
- `image_generation` optional object; OpenAI only
- `reasoning` optional object; OpenAI only, and validated against the selected model
- `tools` optional object or OpenAI-style array; currently supports only the opt-in `web_search` tool on OpenAI

Input rules:

- At least one of `message` or `input` must be supplied
- `MAX_INPUT_CHARS` applies to text content only
- `MAX_REQUEST_BYTES` applies to the raw JSON request body and matters for base64 image uploads
- `MAX_OUTPUT_TOKENS` is enforced server-side; increase the deployment setting for long or reasoning-heavy answers
- OpenAI image parts use `type: "image"` or `type: "input_image"` with exactly one of `image_url` or `file_id`
- image detail levels currently supported by the gateway are `auto`, `low`, `high`, and `original`
- Anthropic and Gemini remain text-only under the current gateway contract

GPT-6 Astra (`gpt-6-astra`) supports reasoning efforts `low`, `medium`, `high`, `xhigh`, and `max`, with `standard` and `pro` modes. It does not support `none`. See the [official Astra guide](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6-astra). If your deployment sets `OPENAI_ALLOWED_MODELS`, add `gpt-6-astra` to that list to expose it in model discovery and the browser picker.

Tool-enabled requests are opt-in. Existing requests that omit `reasoning` and `tools` retain their existing upstream payload and response shape.

Canonical gateway form for web search:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "What changed in the latest release?",
  "reasoning": {
    "effort": "medium",
    "summary": "auto"
  },
  "tools": {
    "web_search": {
      "enabled": true,
      "search_context_size": "medium",
      "user_location": { "type": "approximate" }
    }
  }
}
```

The gateway also accepts the direct OpenAI-style form you can copy from the API workbench:

```json
{
  "tools": [
    {
      "type": "web_search",
      "user_location": { "type": "approximate" },
      "search_context_size": "medium"
    }
  ]
}
```

Supported web-search options include `search_context_size` (`low`, `medium`, or `high`), approximate `user_location`, `filters.allowed_domains`, `filters.blocked_domains`, `external_web_access`, and `return_token_budget` (`default` or `unlimited`). Set `include_sources: true` in the gateway web-search object to include the complete upstream source list in the normalized response.

Successful non-streaming response:

```json
{
  "response": "Here is the summary...",
  "images": [],
  "request_id": "4d9d58ab-f6b2-4b20-8b2e-53be5a286056",
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "response_id": "resp_def456",
  "previous_response_id": "resp_abc123",
  "conversation_id": "user-123-session-456"
}
```

The `response` field is normalized across providers:

- OpenAI: `output_text` with fallback to concatenated text from `output`
- OpenAI images: collected from `output` items with `type: "image_generation_call"` into `images[]`
- OpenAI web search: cited URLs are returned in `citations[]`; when requested, complete consulted sources are returned in `sources[]`
- OpenAI reasoning summaries: returned in `reasoning_summary` when the upstream response includes one
- Anthropic: concatenated text items from `content`
- Gemini: concatenated text parts from `candidates[].content.parts`

When web search is enabled, a successful non-streaming response may also include:

```json
{
  "citations": [
    {
      "url": "https://example.com/article",
      "title": "Example article",
      "start_index": 42,
      "end_index": 86
    }
  ],
  "sources": []
}
```

`citations` contains the URLs cited in the answer. `sources` is included only when `tools.web_search.include_sources` is `true` and contains the complete source metadata returned by OpenAI.

Streaming response:

- status `200`
- content type `text/event-stream; charset=utf-8`
- response body is the OpenAI SSE stream forwarded through unchanged
- response headers include `x-request-id`, `x-provider`, and `x-model`
- useful client events include `response.output_text.delta`, `response.image_generation_call.partial_image`, and `response.output_item.done`
- web-search citations are available in the final OpenAI message output item's `annotations`; clients that need normalized `citations[]` should use non-streaming mode or normalize the streamed output themselves

Validation and error behavior:

- `400` when the payload is invalid, text is too long, image input or image generation is used on an unsupported provider, provider is unsupported, or model is not allowed
- `413` when the raw request body is too large
- upstream provider errors are passed through with the upstream status when possible
- all error payloads include `request_id`

CORS behavior:

- `OPTIONS /chat` returns `204`
- `POST /chat` and streaming responses include `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods`, and `Access-Control-Allow-Headers`
- `GET /health` and static asset responses also include CORS headers when the request has an `Origin`
- `ALLOWED_ORIGINS` defaults to `*`
- set `ALLOWED_ORIGINS` to a comma-separated allowlist in production for stricter browser access control
- when the request `Origin` is not allowed, the preflight request returns `403 Origin not allowed`

Example error:

```json
{
  "error": "model is not allowed",
  "request_id": "109ce3f2-1892-4051-928d-cf7a83c99569"
}
```

## Client usage rules

- Call your own gateway endpoint, not the provider directly.
- Do not send provider API keys from the client.
- Use `message` for text-only flows and `input` for OpenAI multimodal flows.
- Fetch `/providers` and the provider model endpoint before building a model picker; use the returned model IDs and capabilities rather than hardcoding them.
- Persist the returned `response_id` and send it back later as `previous_response_id` for OpenAI follow-up turns.
- Use a stable application-level `conversation_id` if you want consistent OpenAI safety attribution across turns.
- Only request models that the gateway allowlist permits.

See [client integration guide](./docs/client-integration.md) for copy-ready client examples and [API reference](./docs/api-reference.md) for the server contract.

## Reuse in other apps

If another web app, CLI, or service needs model access, point it at this gateway instead of calling providers directly.

Use these request patterns:

Text only:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "Summarize this document."
}
```

Image to text:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "input": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "What is in this image?" },
        { "type": "image", "image_url": "data:image/png;base64,..." }
      ]
    }
  ]
}
```

Text to image:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "Draw a clean travel poster for Kyoto in spring.",
  "image_generation": {
    "enabled": true,
    "force": true,
    "quality": "high",
    "output_format": "png"
  }
}
```

Web search:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "Who is performing tonight and tomorrow at the Blue Note in New York? Return each show as JSON with time and cost.",
  "reasoning": {
    "effort": "medium",
    "summary": "auto"
  },
  "tools": {
    "web_search": {
      "enabled": true,
      "search_context_size": "medium",
      "user_location": { "type": "approximate" }
    }
  }
}
```

Image to image:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "input": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "Restyle this image as a watercolor." },
        { "type": "image", "image_url": "data:image/png;base64,..." }
      ]
    }
  ],
  "image_generation": {
    "enabled": true,
    "force": true,
    "action": "edit",
    "output_format": "png"
  }
}
```

Client handling rules:

- Render `response` when present.
- Render each returned image from `images[]` using `data:${mime_type};base64,${image_base64}`.
- Save `response_id` after successful OpenAI turns and send it back later as `previous_response_id`.
- Use `message` for text-only flows and `input` for multimodal flows.
- Keep provider API keys out of clients and inside this gateway only.

The bundled browser test UI uses the discovery endpoint to populate a single model selector, remembers the provider and model in browser `sessionStorage` for the current tab, and shows web-search controls only for models advertising `capabilities.web_search`. This browser-only session memory is not part of the gateway API; mobile clients should persist their own selection if desired.

## Cloud Run setup

1. Create or update the provider secrets:

   ```bash
   printf '%s' "$OPENAI_API_KEY" | gcloud secrets create OPENAI_API_KEY --data-file=- || true
   printf '%s' "$ANTHROPIC_API_KEY" | gcloud secrets create ANTHROPIC_API_KEY --data-file=- || true
   printf '%s' "$GEMINI_API_KEY" | gcloud secrets create GEMINI_API_KEY --data-file=- || true

   printf '%s' "$OPENAI_API_KEY" | gcloud secrets versions add OPENAI_API_KEY --data-file=-
   printf '%s' "$ANTHROPIC_API_KEY" | gcloud secrets versions add ANTHROPIC_API_KEY --data-file=-
   printf '%s' "$GEMINI_API_KEY" | gcloud secrets versions add GEMINI_API_KEY --data-file=-
   ```

2. Create a dedicated service account:

   ```bash
   gcloud iam service-accounts create "${SERVICE_ACCOUNT_NAME}" \
     --display-name="LLM Gateway Service Account"
   ```

3. Grant secret access:

   ```bash
   gcloud secrets add-iam-policy-binding OPENAI_API_KEY \
     --member="serviceAccount:${SERVICE_ACCOUNT_EMAIL}" \
     --role="roles/secretmanager.secretAccessor"
   gcloud secrets add-iam-policy-binding ANTHROPIC_API_KEY \
     --member="serviceAccount:${SERVICE_ACCOUNT_EMAIL}" \
     --role="roles/secretmanager.secretAccessor"
   gcloud secrets add-iam-policy-binding GEMINI_API_KEY \
     --member="serviceAccount:${SERVICE_ACCOUNT_EMAIL}" \
     --role="roles/secretmanager.secretAccessor"
   ```

4. First deploy to Cloud Run:

   ```bash
   gcloud run deploy "${SERVICE_NAME}" \
     --source . \
     --region "${REGION}" \
     --service-account "${SERVICE_ACCOUNT_EMAIL}" \
     --set-env-vars "DEFAULT_PROVIDER=openai,OPENAI_DEFAULT_MODEL=gpt-5.6-luna,OPENAI_ALLOWED_MODELS=gpt-6-luna,gpt-6-astra,gpt-5.6-sol,gpt-5.6-terra,gpt-5.6-luna,gpt-5.4-mini,ANTHROPIC_DEFAULT_MODEL=claude-sonnet-5,ANTHROPIC_ALLOWED_MODELS=claude-fable-5,claude-opus-5,claude-sonnet-5,claude-haiku-4-5-20251001,GEMINI_DEFAULT_MODEL=gemini-2.5-flash,GEMINI_ALLOWED_MODELS=gemini-2.5-flash,ALLOWED_ORIGINS=https://your-app.example" \
     --set-secrets "OPENAI_API_KEY=OPENAI_API_KEY:latest,ANTHROPIC_API_KEY=ANTHROPIC_API_KEY:latest,GEMINI_API_KEY=GEMINI_API_KEY:latest" \
     --allow-unauthenticated
   ```

5. Update an existing deployment without replacing all config:

   ```bash
   gcloud run deploy "${SERVICE_NAME}" \
     --source . \
     --region "${REGION}" \
     --update-env-vars "DEFAULT_PROVIDER=openai,OPENAI_DEFAULT_MODEL=gpt-5.6-luna,OPENAI_ALLOWED_MODELS=gpt-6-luna,gpt-6-astra,gpt-5.6-sol,gpt-5.6-terra,gpt-5.6-luna,gpt-5.4-mini,ANTHROPIC_DEFAULT_MODEL=claude-sonnet-5,ANTHROPIC_ALLOWED_MODELS=claude-fable-5,claude-opus-5,claude-sonnet-5,claude-haiku-4-5-20251001,GEMINI_DEFAULT_MODEL=gemini-2.5-flash,GEMINI_ALLOWED_MODELS=gemini-2.5-flash" \
     --update-secrets "OPENAI_API_KEY=OPENAI_API_KEY:latest,ANTHROPIC_API_KEY=ANTHROPIC_API_KEY:latest,GEMINI_API_KEY=GEMINI_API_KEY:latest"
   ```

6. Describe the live service:

   ```bash
   gcloud run services describe "${SERVICE_NAME}" \
     --region "${REGION}"
   ```

7. View logs:

   ```bash
   gcloud run services logs read "${SERVICE_NAME}" \
     --region "${REGION}" \
     --limit=50
   ```

   Real-time tailing is also available:

   ```bash
   gcloud beta run services logs tail "${SERVICE_NAME}" \
     --project "${PROJECT_ID}"
   ```

8. Open the deployed URL:

   ```bash
   gcloud run services describe "${SERVICE_NAME}" \
     --region "${REGION}" \
     --format='value(status.url)'
   ```

Notes:

- `--set-env-vars` and `--set-secrets` replace the existing full set for that deploy command.
- `--update-env-vars` and `--update-secrets` are the safer choice for incremental updates.
- If `OPENAI_ALLOWED_MODELS` is omitted, the OpenAI allowlist falls back to `ALLOWED_MODELS`; if neither is set, it includes the active OpenAI models in `model-registry.js` and the configured default.
- For web-search or reasoning-heavy production requests, include `MAX_OUTPUT_TOKENS=2400` (or a value appropriate for your cost and latency budget) in the Cloud Run environment variables.
- If you later want the gateway private, remove `--allow-unauthenticated` and front it with your chosen auth layer.

## Implementation notes

- OpenAI uses `POST /v1/responses` on the configured OpenAI base URL.
- Anthropic uses `POST /v1/messages` on the configured Anthropic base URL.
- Gemini uses `POST /models/{model}:generateContent` on the configured Gemini base URL.
- `MAX_OUTPUT_TOKENS` is enforced server-side and not client-controlled.
- Only OpenAI currently supports upstream-native threading and SSE in this gateway.
- Anthropic and Gemini currently operate as one-shot requests under the existing request contract.
- For production, add caller authentication, rate limiting, and structured logging.
