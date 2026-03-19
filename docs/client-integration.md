# Client Integration Guide

This document is the handoff contract for any client implementation that needs to talk to this gateway.

## Base rule

The client must call this service's `POST /chat` endpoint. It must not call OpenAI directly and it must not handle the OpenAI API key.

## Endpoint

- Local: `http://localhost:8080/chat`
- Deployed: `<your-gateway-base-url>/chat`

For browser clients, the gateway also handles `OPTIONS /chat` CORS preflight requests.

## Request contract

Send JSON with this shape:

```json
{
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "message": "Write a two-sentence summary.",
  "conversation_id": "account-42-thread-9",
  "previous_response_id": "resp_abc123",
  "stream": false
}
```

Field rules:

- `message`: required string
- `provider`: optional, use `openai` unless the server adds other providers later
- `model`: optional, but if supplied it must be one of the gateway's allowed models
- `conversation_id`: optional stable identifier from the client app; reuse it across the same conversation
- `previous_response_id`: optional response id from the prior successful assistant turn; use it for follow-up turns
- `stream`: optional boolean

## Non-streaming behavior

Use `stream: false` or omit it.

Success response:

```json
{
  "response": "Two-sentence summary here.",
  "request_id": "9d62bfb0-47b7-4d56-bc2f-bf3860bbfbe1",
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "response_id": "resp_def456",
  "previous_response_id": "resp_abc123",
  "conversation_id": "account-42-thread-9"
}
```

The gateway fills `response` from OpenAI `output_text` when available. If `output_text` is missing, it falls back to concatenated text content from the Responses API `output` array, so clients should read only the gateway's normalized `response` field.

Client requirements:

- Render `response` to the user.
- Save `response_id` after every successful assistant turn.
- Send that saved value back later as `previous_response_id`.
- Log or surface `request_id` for debugging.

## Streaming behavior

Use `stream: true`.

The gateway returns server-sent events and forwards the OpenAI stream through. The client should:

- treat the response as SSE
- append text on `response.output_text.delta`
- capture the response id from `response.created` or `response.completed`
- stop on `data: [DONE]`

Response headers to expect:

- `content-type: text/event-stream; charset=utf-8`
- `x-request-id: <uuid>`
- `x-provider: openai`
- `x-model: <model>`

## Browser and CORS requirements

If the client runs in a browser:

- send requests to the gateway origin, not OpenAI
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

Non-streaming:

```bash
curl -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-4.1-mini",
    "message": "Summarize the following text in two sentences.",
    "conversation_id": "demo-thread-1"
  }'
```

Streaming:

```bash
curl -N -X POST http://localhost:8080/chat \
  -H "content-type: application/json" \
  -d '{
    "provider": "openai",
    "model": "gpt-4.1-mini",
    "message": "Stream a short poem about clean APIs.",
    "conversation_id": "demo-thread-1",
    "stream": true
  }'
```

## Minimal JavaScript example

```js
async function sendChat({
  baseUrl,
  message,
  model = 'gpt-4.1-mini',
  conversationId,
  previousResponseId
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
      conversation_id: conversationId,
      previous_response_id: previousResponseId,
      stream: false
    })
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || 'Chat request failed');
  }

  return data;
}
```

Minimal browser preflight example:

```bash
curl -i -X OPTIONS http://localhost:8080/chat \
  -H "Origin: https://app.example.com" \
  -H "Access-Control-Request-Method: POST"
```

Streaming example:

```js
async function streamChat({
  baseUrl,
  message,
  model = 'gpt-4.1-mini',
  conversationId,
  previousResponseId,
  onTextDelta,
  onResponseId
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
      conversation_id: conversationId,
      previous_response_id: previousResponseId,
      stream: true
    })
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
    const events = buffer.split('\n\n');
    buffer = events.pop() || '';

    for (const rawEvent of events) {
      const dataLines = rawEvent
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());

      for (const dataLine of dataLines) {
        if (dataLine === '[DONE]') return;

        const event = JSON.parse(dataLine);

        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
          onTextDelta(event.delta);
        }

        if (
          (event.type === 'response.created' || event.type === 'response.completed') &&
          typeof event.response?.id === 'string'
        ) {
          onResponseId(event.response.id);
        }
      }
    }
  }
}
```

## Minimal Python example

```python
import requests


def send_chat(base_url, message, model="gpt-4.1-mini", conversation_id=None, previous_response_id=None):
    response = requests.post(
        f"{base_url}/chat",
        json={
            "provider": "openai",
            "model": model,
            "message": message,
            "conversation_id": conversation_id,
            "previous_response_id": previous_response_id,
            "stream": False,
        },
        timeout=60,
    )
    data = response.json()

    if not response.ok:
        raise RuntimeError(data.get("error", "Chat request failed"))

    return data
```

## Error handling

The client should treat all non-2xx responses as failures and parse:

```json
{
  "error": "human-readable message",
  "request_id": "uuid"
}
```

Typical causes:

- missing or empty `message`
- unsupported `provider`
- disallowed `model`
- oversized request body
- upstream provider failure

## State management rules for the next coding agent

- Maintain `conversation_id` per app conversation or thread.
- Maintain `previous_response_id` per assistant turn chain.
- Replace the stored `previous_response_id` with the latest returned `response_id` after each successful completion.
- Do not invent additional request fields unless the gateway is extended first.
- If the UI supports streaming, use the SSE path and incremental rendering.
- If the UI does not support streaming, use standard JSON mode first.
