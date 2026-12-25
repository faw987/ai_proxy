# Client Integration Guide

This document is the handoff contract for clients that need to talk to this gateway.

For the full server contract, see [API reference](./api-reference.md).

## Base rule

The client must call this service's `POST /chat` endpoint. It must not call providers directly and it must not handle provider API keys.

## Endpoint

- Local: `http://localhost:8080/chat`
- Deployed: `<your-gateway-base-url>/chat`

For browser clients, the gateway also handles `OPTIONS` preflight requests for `/chat`, `/providers`, and `/providers/:provider/models`.

## Model discovery

Clients can discover the provider and model options exposed by this gateway instead of hardcoding model IDs:

- `GET /providers`
- `GET /providers/:provider/models`

The model response includes the model ID, display name, status, limits, supported upstream endpoints, and gateway capabilities. Clients should use the returned model IDs exactly as provided.

Recommended discovery flow:

1. Fetch `GET /providers` when the client starts or refreshes its configuration.
2. Fetch `GET /providers/{provider}/models` after the user chooses a provider.
3. Populate the model picker from `models[].id` and display `models[].display_name`.
4. Use `default_model` when no model has been selected yet.
5. Use `models[].capabilities` to show or hide image, web-search, streaming, and continuation controls.
6. Use `models[].reasoning` to populate model-specific reasoning controls instead of assuming every model accepts the same values.

The returned model list is already filtered by the gateway's environment allowlist. If discovery fails, the client should show an error or retry rather than inventing model IDs.

Discovery does not verify provider credentials. A provider may appear in the list while chat requests for it still fail with `500` until the server-side API key is configured.

Example capability check:

```text
if model.capabilities.web_search == true:
    show web-search controls
else:
    hide web-search controls
```

The bundled browser test UI uses this flow, displays one real model selector, and remembers the provider/model choice in browser `sessionStorage` for the current tab. That browser behavior is not a server-side session feature; an iOS app should persist its own selection if desired.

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
- `reasoning`: optional object; currently supported only for OpenAI reasoning models and validated against the selected model's discovery metadata
- `tools`: optional object or OpenAI-style array; currently supports only OpenAI `web_search`

Input rules:

- Use `message` for the current text-only contract.
- Use `input` when you need structured content parts such as images.
- Supported content part types are `text` / `input_text` and `image` / `input_image`.
- Image parts must supply exactly one of `image_url` or `file_id`.
- `detail` may be `auto`, `low`, `high`, or `original`.
- For Anthropic and Gemini, image inputs are not yet supported.
- The gateway's `MAX_OUTPUT_TOKENS` setting defaults to `600` and is not client-controlled. Deploy a larger value, such as `2400`, for long or reasoning-heavy responses.

`image_generation` rules:

- Set `enabled: true` to expose the OpenAI image generation tool.
- Set `force: true` if the client requires an image tool call.
- Useful fields are `action`, `size`, `quality`, `output_format`, `background`, `output_compression`, `partial_images`, and `model`.

`reasoning` and `tools` rules:

- Send reasoning settings only when the selected model advertises the requested values.
- Web search is explicit opt-in; omitting `tools` preserves the existing behavior.
- The canonical gateway form is `tools.web_search` with `enabled`, `search_context_size`, optional `user_location`, optional domain filters, and optional `include_sources`.
- The gateway also accepts a one-element OpenAI-style array containing `{ "type": "web_search" }`.
- The gateway does not pass arbitrary tool definitions through.
- Web search is currently supported only for OpenAI models whose discovery metadata includes `capabilities.web_search: true`.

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
- If the response includes `citations`, render the cited URLs as visible, clickable links.
- If the response includes `sources`, use them as the complete consulted-source list; they appear only when requested with `tools.web_search.include_sources: true`.
- If the response includes `reasoning_summary`, treat it as optional explanatory output, not as the model's hidden chain of thought.

## Streaming behavior

Use `stream: true` only with `provider: "openai"`.

The gateway returns server-sent events and forwards the OpenAI stream through. The client should:

- treat the response as SSE
- append text on `response.output_text.delta`
- show partial images on `response.image_generation_call.partial_image`
- capture final image outputs from `response.output_item.done` when `item.type === "image_generation_call"`
- capture the response id from `response.created` or `response.completed`
- for web search, inspect the final message item's `content[].annotations[]` for `type: "url_citation"` and render those links
- stop on `data: [DONE]`

Response headers to expect:

- `content-type: text/event-stream; charset=utf-8`
- `x-request-id: <uuid>`
- `x-provider: openai`
- `x-model: <model>`

## Browser and CORS requirements

If the client runs in a browser:

- send requests to the gateway origin, not the upstream provider
- expect the browser to send `OPTIONS` before cross-origin `GET` or `POST` requests when needed
- configure the server's `ALLOWED_ORIGINS` env var to include the browser origin in production
- use a comma-separated allowlist such as `https://app.example.com,https://admin.example.com` when more than one origin needs access
- expect preflight to fail with `403 Origin not allowed` if the browser origin is not on the allowlist

CORS response headers for browser requests:

- `Access-Control-Allow-Origin`
- `Access-Control-Allow-Methods: GET, POST, OPTIONS`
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

### Web search

Web search is opt-in and only changes requests that include the new `tools` field. The gateway accepts the same hosted-tool shape used by the OpenAI Responses API:

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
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
  }'
```

For a non-streaming response, cited links appear in `citations[]`. Add `"include_sources": true` inside `tools.web_search` when the client also needs the complete source list. Streaming requests continue to forward the upstream OpenAI event stream unchanged.

For a response that must be parsed as JSON, request that format in the prompt and allocate enough server-side `MAX_OUTPUT_TOKENS` for both reasoning and the visible JSON. The gateway currently does not expose a client-controlled `response_format` field.

## iOS handoff notes

An iOS client can use the same JSON contract with `URLSession`:

- Keep the gateway base URL in app configuration; do not embed provider API keys.
- Fetch provider/model discovery before presenting provider and model pickers.
- Persist the selected provider/model locally with `UserDefaults` if the choice should survive app launches.
- Build `POST /chat` with `Encodable` models and omit optional fields when they are not being used.
- Start with `stream: false` for the simplest integration and normalized `citations[]` responses.
- When streaming is needed, use `URLSession.bytes(for:)` and parse the gateway's SSE events; the gateway forwards OpenAI events unchanged.
- Store the latest OpenAI `response_id` per conversation and send it as `previous_response_id` on the next turn.
- Use an application-level `conversation_id` for stable per-conversation safety attribution; do not use it as a secret.

Minimal iOS request shape:

```json
{
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "message": "What changed today?",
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
  },
  "stream": false
}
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
  imageGeneration,
  reasoning,
  tools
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
      reasoning,
      tools,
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
