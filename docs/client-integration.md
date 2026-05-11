# Client Integration Guide

This document is the handoff contract for clients that need to talk to this gateway.

For the full server contract, see [API reference](./api-reference.md).

## Base rule

The client must call this service's `POST /chat` endpoint. It must not call providers directly and it must not handle provider API keys.

## Endpoint

- Local: `http://localhost:8080/chat`
- Deployed: `<your-gateway-base-url>/chat`

For browser clients, the gateway also handles `OPTIONS /chat` CORS preflight requests.

## Request contract

Text-only request:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "Write a two-sentence summary.",
  "conversation_id": "account-42-thread-9",
  "previous_response_id": "resp_abc123",
  "stream": false
}
```

Multimodal request:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "input": [
    {
      "role": "user",
      "content": [
        { "type": "text", "text": "Describe this image." },
        {
          "type": "image",
          "image_url": "data:image/png;base64,...",
          "detail": "high"
        }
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

Field rules:

- `provider`: optional, supported values are `openai`, `anthropic`, and `gemini`; `google` is accepted as an alias for `gemini`
- `model`: optional, but if supplied it must be one of the gateway's allowed models for that provider
- `message`: optional string; use it for text-only requests
- `input`: optional string or array of structured message items; use it for OpenAI image input
- `message` and `input`: mutually exclusive
- `conversation_id`: optional stable identifier from the client app; reuse it across the same conversation
- `previous_response_id`: optional response id from the prior successful assistant turn; use it only for OpenAI follow-up turns
- `stream`: optional boolean; currently supported only for `openai`
- `image_generation`: optional object; currently supported only for `openai`

Input rules:

- Use `message` for the current text-only contract.
- Use `input` when you need structured content parts such as images.
- Supported content part types are `text` / `input_text` and `image` / `input_image`.
- Image parts must supply exactly one of `image_url` or `file_id`.
- `detail` may be `auto`, `low`, `high`, or `original`.
- For Anthropic and Gemini, image inputs are not yet supported.

`image_generation` rules:

- Set `enabled: true` to expose the OpenAI image generation tool.
- Set `force: true` if the client requires an image tool call.
- Useful fields are `action`, `size`, `quality`, `output_format`, `background`, `output_compression`, `partial_images`, and `model`.

## Non-streaming behavior

Use `stream: false` or omit it.

Success response:

```json
{
  "response": "Two-sentence summary here.",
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
  "request_id": "9d62bfb0-47b7-4d56-bc2f-bf3860bbfbe1",
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "response_id": "resp_def456",
  "previous_response_id": "resp_abc123",
  "conversation_id": "account-42-thread-9"
}
```

Client requirements:

- Render `response` when it is non-empty.
- Render each returned image from `images[]`.
- Build an image `src` as `data:${mime_type};base64,${image_base64}`.
- Save `response_id` after every successful OpenAI assistant turn.
- Send that saved value back later as `previous_response_id` only when the provider is `openai`.
- Log or surface `request_id` for debugging.

## Streaming behavior

Use `stream: true` only with `provider: "openai"`.

The gateway returns server-sent events and forwards the OpenAI stream through. The client should:

- treat the response as SSE
- append text on `response.output_text.delta`
- show partial images on `response.image_generation_call.partial_image`
- capture final image outputs from `response.output_item.done` when `item.type === "image_generation_call"`
- capture the response id from `response.created` or `response.completed`
- stop on `data: [DONE]`

Response headers to expect:

- `content-type: text/event-stream; charset=utf-8`
- `x-request-id: <uuid>`
- `x-provider: openai`
- `x-model: <model>`

## Browser and CORS requirements

If the client runs in a browser:

- send requests to the gateway origin, not the upstream provider
- expect the browser to send `OPTIONS /chat` before `POST /chat` when needed
- configure the server's `ALLOWED_ORIGINS` env var to include the browser origin in production
- use a comma-separated allowlist such as `https://app.example.com,https://admin.example.com` when more than one origin needs access
- expect preflight to fail with `403 Origin not allowed` if the browser origin is not on the allowlist

Headers exposed by the gateway for browser requests:

- `Access-Control-Allow-Origin`
- `Access-Control-Allow-Methods: POST, OPTIONS`
- `Access-Control-Allow-Headers: content-type`

The same CORS logic is applied to streaming responses. `GET /health` and static files also include CORS headers when the request includes an allowed `Origin`.

## Minimal curl examples

### Text only

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-5.4-mini",
    "message": "Summarize the following text in two sentences.",
    "conversation_id": "demo-thread-1"
  }'
```

### Image input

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
          { "type": "text", "text": "What is in this image?" },
          { "type": "image", "image_url": "https://example.com/example.png" }
        ]
      }
    ]
  }'
```

### Image generation

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-5.4-mini",
    "message": "Draw a vintage travel poster for the Alps.",
    "image_generation": {
      "enabled": true,
      "force": true,
      "quality": "high",
      "output_format": "png"
    }
  }'
```

## Minimal JavaScript example

```js
function buildImageSrc(image) {
  return `data:${image.mime_type};base64,${image.image_base64}`;
}

async function sendChat({
  baseUrl,
  model = 'gpt-5.4-mini',
  message,
  input,
  conversationId,
  previousResponseId,
  imageGeneration
}) {
  const response = await fetch(`${baseUrl}/chat`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      provider: 'openai',
      model,
      message,
      input,
      conversation_id: conversationId,
      previous_response_id: previousResponseId,
      image_generation: imageGeneration,
      stream: false
    })
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || 'Chat request failed');
  }

  return {
    ...data,
    imageUrls: Array.isArray(data.images) ? data.images.map(buildImageSrc) : []
  };
}
```

Streaming example:

```js
function handleStreamEvent(event, handlers) {
  if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
    handlers.onTextDelta?.(event.delta);
    return;
  }

  if (
    event.type === 'response.image_generation_call.partial_image' &&
    typeof event.partial_image_b64 === 'string'
  ) {
    handlers.onPartialImage?.(
      `data:image/png;base64,${event.partial_image_b64}`,
      event.partial_image_index
    );
    return;
  }

  if (
    event.type === 'response.output_item.done' &&
    event.item?.type === 'image_generation_call' &&
    typeof event.item.result === 'string'
  ) {
    const format = event.item.output_format || 'png';
    const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    handlers.onFinalImage?.(`data:${mimeType};base64,${event.item.result}`, event.item);
  }

  if (
    (event.type === 'response.created' || event.type === 'response.completed') &&
    typeof event.response?.id === 'string'
  ) {
    handlers.onResponseId?.(event.response.id);
  }
}

async function streamChat({ baseUrl, payload, handlers }) {
  const response = await fetch(`${baseUrl}/chat`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Streaming chat request failed');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\\n\\n');
    buffer = events.pop() || '';

    for (const rawEvent of events) {
      const dataLines = rawEvent
        .split('\\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());

      for (const dataLine of dataLines) {
        if (dataLine === '[DONE]') return;
        handleStreamEvent(JSON.parse(dataLine), handlers);
      }
    }
  }
}
```

## Integration notes

- Maintain `previous_response_id` per OpenAI assistant turn chain.
- Replace the stored `previous_response_id` with the latest returned `response_id` after each successful OpenAI completion.
- Keep using plain `message` for current Anthropic and Gemini clients.
- When the UI adds image upload, prefer data URLs for local files and hosted URLs for remote images.
- If the UI does not support streaming, use standard JSON mode first.
