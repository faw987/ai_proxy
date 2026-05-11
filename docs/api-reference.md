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
- `stream`: optional boolean; currently supported only for OpenAI
- `image_generation`: optional object; currently supported only for OpenAI

Input rules:

- At least one of `message` or `input` must be supplied.
- `MAX_INPUT_CHARS` limits text content only.
- `MAX_REQUEST_BYTES` limits the raw JSON body size and matters for base64 image uploads.
- For OpenAI, `input` may be a plain string or an array of message objects with `role` and `content`.
- Supported structured content part types are `text` / `input_text` and `image` / `input_image`.
- Image content must include exactly one of `image_url` or `file_id`.
- `detail` for image inputs may be `auto`, `low`, `high`, or `original`.
- For Anthropic and Gemini, image parts are rejected and structured `input` must flatten to plain text.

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

Provider behavior:

- `openai`: text, image input, image generation, native threading, and streaming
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

Normalization rules:

- OpenAI text: `output_text` with fallback to concatenated text from `output[].content[].text`
- OpenAI images: collected from `output[]` items with `type: "image_generation_call"`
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

## Errors

Error body:

```json
{
  "error": "human-readable message",
  "request_id": "109ce3f2-1892-4051-928d-cf7a83c99569"
}
```

Common statuses:

- `400`: invalid request payload, unsupported provider, disallowed model, unsupported streaming mode, or unsupported image usage on a non-OpenAI provider
- `413`: oversized request body
- `500`: missing provider credential or other server-side failure
- provider status passthrough: upstream provider returned an error and the gateway forwarded its status when possible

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
