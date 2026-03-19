# LLM Gateway Starter

Minimal Node.js gateway that keeps the OpenAI API key on the server side and exposes a narrow `/chat` API for clients.

## What it includes

- `GET /health` health check
- `POST /chat` chat endpoint for standard and streaming requests
- `OPTIONS /chat` CORS preflight handler
- server-side provider and model validation
- server-side input and output limits
- OpenAI Responses API integration
- `previous_response_id` pass-through for multi-turn follow-ups
- `conversation_id` hashing into OpenAI `safety_identifier`
- tiny static web UI for local testing

## Local run

Requirements:

- Node.js `>=20`

1. Set the required environment variable:

   ```bash
   export OPENAI_API_KEY="sk-..."
   ```

2. Optional configuration:

   ```bash
   export PORT="8080"
   export HOST="0.0.0.0"
   export DEFAULT_MODEL="gpt-4.1-mini"
   export ALLOWED_MODELS="gpt-4.1-mini,gpt-4.1"
   export ALLOWED_ORIGINS="https://your-app.example"
   export MAX_INPUT_CHARS="8000"
   export MAX_OUTPUT_TOKENS="600"
   export OPENAI_API_BASE_URL="https://api.openai.com/v1"
   ```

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

## Endpoints

### `GET /health`

Returns:

```json
{
  "ok": true,
  "service": "llm-gateway"
}
```

### `POST /chat`

This is the only application API clients should call.

Request body:

```json
{
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "message": "Summarize this document",
  "conversation_id": "user-123-session-456",
  "previous_response_id": "resp_abc123",
  "stream": false
}
```

Request fields:

- `message` required string, trimmed, must not exceed `MAX_INPUT_CHARS`
- `provider` optional string, defaults to `openai`
- `model` optional string, defaults to `DEFAULT_MODEL`, must be in `ALLOWED_MODELS`
- `conversation_id` optional string, not returned upstream directly; the server hashes it and sends it to OpenAI as `safety_identifier`
- `previous_response_id` optional string, used for follow-up turns on the same OpenAI response thread
- `stream` optional boolean, defaults to `false`

Successful non-streaming response:

```json
{
  "response": "Here is the summary...",
  "request_id": "4d9d58ab-f6b2-4b20-8b2e-53be5a286056",
  "provider": "openai",
  "model": "gpt-4.1-mini",
  "response_id": "resp_def456",
  "previous_response_id": "resp_abc123",
  "conversation_id": "user-123-session-456"
}
```

The `response` field is populated from OpenAI `output_text` when present. If that field is absent, the gateway falls back to concatenating text items from the Responses API `output` array.

Streaming response:

- status `200`
- content type `text/event-stream; charset=utf-8`
- response body is the OpenAI SSE stream forwarded through unchanged
- response headers include `x-request-id`, `x-provider`, and `x-model`

Validation and error behavior:

- `400` when `message` is missing, empty, too long, provider is unsupported, or model is not allowed
- `413` when the raw request body is too large
- upstream OpenAI errors are passed through with the upstream status when possible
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

- Call your own gateway endpoint, not OpenAI directly.
- Do not send `OPENAI_API_KEY` from the client.
- Always send `message` as a plain string.
- Persist the returned `response_id` and send it back later as `previous_response_id` for follow-up turns.
- Use a stable application-level `conversation_id` if you want consistent safety attribution across turns.
- Only request models that the gateway allowlist permits.

See [`docs/client-integration.md`](docs/client-integration.md) for copy-ready examples and integration guidance for another coding agent.

## Cloud Run setup

1. Create the secret:

   ```bash
   printf '%s' "$OPENAI_API_KEY" | gcloud secrets create OPENAI_API_KEY --data-file=-
   ```

2. Create a dedicated service account:

   ```bash
   gcloud iam service-accounts create llm-gateway-sa \
     --display-name="LLM Gateway Service Account"
   ```

3. Grant secret access:

   ```bash
   PROJECT_ID="$(gcloud config get-value project)"
   gcloud secrets add-iam-policy-binding OPENAI_API_KEY \
     --member="serviceAccount:llm-gateway-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   ```

4. Deploy to Cloud Run:

   ```bash
   gcloud run deploy llm-gateway \
     --source . \
     --region us-central1 \
     --service-account "llm-gateway-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
     --set-env-vars "ALLOWED_ORIGINS=https://your-app.example" \
     --set-secrets "OPENAI_API_KEY=OPENAI_API_KEY:latest" \
     --allow-unauthenticated
   ```

## Implementation notes

- The gateway currently supports only `openai`.
- Internally it calls `POST /v1/responses` on the configured OpenAI base URL.
- `MAX_OUTPUT_TOKENS` is enforced server-side and not client-controlled.
- The provider switch is already present in the request contract so other providers can be added behind `/chat` later.
- For production, add caller authentication, rate limiting, and structured logging.
