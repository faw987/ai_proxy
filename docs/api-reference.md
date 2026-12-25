# API Reference

This document describes the gateway's application-facing API.

## Base URL

- Local: `http://localhost:8080`
- Deployed: `<your-cloud-run-url>`

## Health check

### `GET /health`

Response:

```json
{
  "ok": true,
  "service": "llm-gateway"
}
```

## Provider and model discovery

### `GET /providers`

Returns the providers currently configured in the gateway:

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

Returns the active, gateway-allowed models for a provider. The response includes model IDs, lifecycle status, limits, supported upstream endpoints, capabilities, and—when applicable—model-specific reasoning options. Environment allowlists can reduce this list but cannot add models outside `model-registry.js`.

Clients should use model `id` values exactly as returned. A model picker should use this endpoint rather than hardcoding provider model IDs.

Discovery describes the gateway registry and allowlist; it does not verify that the corresponding provider API key is configured. A listed provider can still return `500` from `POST /chat` if its server-side credential is missing.

Example response shape:

```json
{
  "provider": "openai",
  "display_name": "OpenAI",
  "default_model": "gpt-5.6-luna",
  "models": [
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
  ]
}
```

The registry currently includes:

- OpenAI: `gpt-6-luna`, `gpt-6-astra`, `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, and `gpt-5.4-mini`
- Anthropic: `claude-fable-5`, `claude-opus-5`, `claude-sonnet-5`, and retained `claude-haiku-4-5-20251001`
- Gemini: the existing `gemini-2.5-flash` integration

Unknown providers return `404`.

## Chat

### `POST /chat`

Text-only request:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "Summarize this document in two sentences.",
  "conversation_id": "thread-123",
  "previous_response_id": "resp_abc123",
  "stream": false
}
```

Image input request:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "input": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "What is in this image?" },
        {
          "type": "image",
          "image_url": "data:image/png;base64,...",
          "detail": "high"
        }
      ]
    }
  ]
}
```

Text-to-image or image-to-image request:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "Draw a watercolor lighthouse at dawn.",
  "image_generation": {
    "enabled": true,
    "force": true,
    "action": "generate",
    "size": "1024x1024",
    "quality": "high",
    "output_format": "png",
    "background": "auto"
  }
}
```

Request fields:

- `provider`: optional string; supported values are `openai`, `anthropic`, and `gemini`; `google` is accepted as an alias for `gemini`
- `model`: optional string; defaults to the provider-specific default model and must be in that provider's allowlist
- `message`: optional string; use it for the current text-only contract
- `input`: optional string or array of message objects for structured OpenAI input
- `message` and `input`: mutually exclusive
- `conversation_id`: optional string; currently used only to derive OpenAI `safety_identifier`
- `previous_response_id`: optional string; currently used only for OpenAI follow-up turns
- `stream`: optional boolean; currently supported only for OpenAI models in the registry
- `image_generation`: optional object; currently supported only for OpenAI
- `reasoning`: optional OpenAI reasoning configuration; validated against the selected model
- `tools`: optional object or OpenAI-style array; currently supports only OpenAI `web_search`

Input rules:

- At least one of `message` or `input` must be supplied.
- `MAX_INPUT_CHARS` limits text content only.
- `MAX_REQUEST_BYTES` limits the raw JSON body size and matters for base64 image uploads.
- For OpenAI, `input` may be a plain string or an array of message objects with `role` and `content`.
- Supported structured content part types are `text` / `input_text` and `image` / `input_image`.
- Image content must include exactly one of `image_url` or `file_id`.
- `detail` for image inputs may be `auto`, `low`, `high`, or `original`.
- For Anthropic and Gemini, image parts are rejected and structured `input` must flatten to plain text.
- `MAX_OUTPUT_TOKENS` is a server-side cap; it defaults to `600` and can be raised in the deployment environment for long or reasoning-heavy responses.

`image_generation` fields:

- `enabled`: optional boolean; `false` disables the tool
- `force`: optional boolean; when `true`, the gateway forces OpenAI `tool_choice` to `image_generation`
- `model`: optional string; for example `gpt-image-1`
- `action`: optional string; `auto`, `generate`, or `edit`
- `background`: optional string; `auto`, `opaque`, or `transparent`
- `quality`: optional string; `auto`, `low`, `medium`, or `high`
- `size`: optional string; `auto`, `1024x1024`, `1024x1536`, or `1536x1024`
- `output_format`: optional string; `png`, `jpeg`, or `webp`
- `output_compression`: optional integer from `0` to `100`
- `partial_images`: optional integer from `0` to `3`; useful only with streaming

`reasoning` fields:

- `effort`: model-dependent; for the current OpenAI registry models, use the values advertised by the selected model
- `mode`: currently supported for GPT-6 Astra and the GPT-5.6 models as `standard` or `pro`
- `summary`: currently supports `auto` for the registered OpenAI reasoning models

`tools` web-search forms:

```json
{
  "tools": {
    "web_search": {
      "enabled": true,
      "search_context_size": "medium",
      "user_location": { "type": "approximate" },
      "include_sources": true
    }
  }
}
```

The direct upstream-style array is also accepted:

```json
{
  "tools": [
    {
      "type": "web_search",
      "search_context_size": "medium",
      "user_location": { "type": "approximate" }
    }
  ]
}
```

The gateway currently whitelists web search and does not pass arbitrary tool definitions through. `search_context_size` may be `low`, `medium`, or `high`; domain filters accept up to 100 domains; and `return_token_budget` may be `default` or `unlimited`.

Provider behavior:

- `openai`: text, image input, image generation, native threading, streaming, opt-in web search, and model-validated reasoning controls
- `anthropic`: text-only under the current gateway contract
- `gemini`: text-only under the current gateway contract

### Non-streaming response

Status: `200 OK`

```json
{
  "response": "Here is the summary...",
  "images": [
    {
      "id": "ig_123",
      "image_base64": "...",
      "mime_type": "image/png",
      "output_format": "png",
      "revised_prompt": "A refined prompt...",
      "size": "1024x1024",
      "quality": "high",
      "background": "opaque",
      "action": "generate",
      "status": "completed"
    }
  ],
  "request_id": "4d9d58ab-f6b2-4b20-8b2e-53be5a286056",
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "response_id": "resp_def456",
  "previous_response_id": "resp_abc123",
  "conversation_id": "thread-123"
}
```

Response fields:

- `response`: normalized text returned by the gateway
- `images`: normalized image outputs; empty for text-only responses and non-OpenAI providers
- `request_id`: gateway-generated UUID for debugging
- `provider`: normalized provider name
- `model`: resolved model used for the upstream request
- `response_id`: upstream response identifier when available
- `previous_response_id`: present only for OpenAI thread continuation; otherwise `null`
- `conversation_id`: echo of the request value when supplied
- `citations`: present for web-search requests; normalized cited URL annotations
- `sources`: present when `tools.web_search.include_sources` is `true`
- `reasoning_summary`: present when a requested reasoning summary is returned by OpenAI

Normalization rules:

- OpenAI text: `output_text` with fallback to concatenated text from `output[].content[].text`
- OpenAI images: collected from `output[]` items with `type: "image_generation_call"`
- OpenAI web-search citations: collected from `url_citation` annotations
- OpenAI web-search sources: included only when `tools.web_search.include_sources` is `true`
- Anthropic: concatenated text from `content[].text`
- Gemini: concatenated text from `candidates[].content.parts[].text`

### Streaming response

OpenAI only.

Status: `200 OK`

Headers:

- `content-type: text/event-stream; charset=utf-8`
- `x-request-id: <uuid>`
- `x-provider: openai`
- `x-model: <resolved-model>`

Body:

- OpenAI SSE stream forwarded through unchanged

Useful OpenAI events for clients:

- `response.output_text.delta` for incremental text
- `response.image_generation_call.partial_image` for partial image previews
- `response.output_item.done` for final `image_generation_call` outputs
- `response.created` or `response.completed` for the latest `response.id`
- web-search citations in the final message item's `content[].annotations[]` as `type: "url_citation"`

## Errors

Error body:

```json
{
  "error": "human-readable message",
  "request_id": "109ce3f2-1892-4051-928d-cf7a83c99569"
}
```

Common statuses:

- `400`: invalid request payload, unsupported provider, disallowed model, unsupported streaming mode, unsupported image usage, unsupported reasoning configuration, or unsupported tool/provider combination
- `413`: oversized request body
- `500`: missing provider credential or other server-side failure
- provider status passthrough: upstream provider returned an error and the gateway forwarded its status when possible

## CORS

When an `Origin` header is present, the gateway adds CORS headers to API and static responses.

- `OPTIONS /chat`, `OPTIONS /providers`, and `OPTIONS /providers/:provider/models` return `204` for allowed origins.
- Allowed methods are `GET, POST, OPTIONS`.
- Allowed request headers include `content-type`.
- `ALLOWED_ORIGINS` defaults to `*`; configure an explicit comma-separated allowlist in production.
- A disallowed origin receives `403 Origin not allowed` for preflight requests.

## Examples

### OpenAI image-to-text

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-5.4-mini",
    "input": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "Describe this image." },
          {
            "type": "image",
            "image_url": "https://example.com/example.png",
            "detail": "high"
          }
        ]
      }
    ]
  }'
```

### OpenAI text-to-image

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-5.4-mini",
    "message": "Draw a poster of a train crossing a snowy bridge at sunrise.",
    "image_generation": {
      "enabled": true,
      "force": true,
      "quality": "high",
      "size": "1024x1536",
      "output_format": "png"
    }
  }'
```

### OpenAI image-to-image

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-5.4-mini",
    "input": [
      {
        "role": "user",
        "content": [
          { "type": "text", "text": "Edit this image to look like a watercolor painting." },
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
  }'
```

### OpenAI web search

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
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
  }'
```

Use a larger server-side `MAX_OUTPUT_TOKENS` value for multi-show, citation-heavy, or reasoning-heavy answers. The client cannot override that cap per request.

### OpenAI streaming

```bash
curl -N -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-5.4-mini",
    "message": "Draw a clean line-art owl in flight.",
    "stream": true,
    "image_generation": {
      "enabled": true,
      "force": true,
      "partial_images": 2
    }
  }'
```
