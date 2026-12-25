# Design Alternatives: Artifact and Audio Operations

This note summarizes two strong design options for extending the gateway beyond the current text-plus-image `/chat` contract.

The immediate use case is spreadsheet output from text or image input:

- input: text and/or image
- output: CSV and/or XLSX

It also considers near-term audio expansion:

- speech-to-text
- text-to-speech

## Current Gateway Snapshot

Today the gateway is intentionally narrow:

- application API is centered on `POST /chat`
- non-streaming responses normalize to JSON with `response` plus optional `images`
- OpenAI web-search requests may additionally return `citations`, optional `sources`, and `reasoning_summary`
- streaming responses are OpenAI SSE passthrough
- OpenAI is the only provider with multimodal image input in the current contract
- the current OpenAI tool surface supports `image_generation` plus opt-in `web_search`; arbitrary tool definitions are not forwarded

Relevant local references:

- [`server.js`](../server.js)
- [`docs/api-reference.md`](./api-reference.md)
- [`docs/client-integration.md`](./client-integration.md)

## Design Goal

Add file-oriented and audio-oriented capabilities without turning `/chat` into an inconsistent endpoint that sometimes returns JSON, sometimes raw files, and sometimes audio bytes.

The main design principle is:

- keep chat-like interactions separate from file and media artifact delivery

## Recommended Shared Shape

Regardless of backend strategy, use a shared operations-and-artifacts model:

- `POST /operations`
- `GET /operations/:id`
- `GET /artifacts/:id`

This keeps spreadsheet generation, transcription, and speech generation on the same foundation.

### Operation Envelope

Suggested top-level fields:

```json
{
  "id": "op_123",
  "kind": "spreadsheet_extraction",
  "status": "queued",
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "result": {
    "text": null,
    "json": null,
    "segments": [],
    "artifacts": []
  },
  "error": null
}
```

Suggested `kind` values:

- `spreadsheet_extraction`
- `transcription`
- `speech_generation`

Suggested artifact fields:

```json
{
  "id": "art_1",
  "kind": "spreadsheet",
  "format": "xlsx",
  "mime_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "filename": "invoice.xlsx",
  "bytes": 48291,
  "download_url": "/artifacts/art_1",
  "expires_at": null
}
```

Why this shape:

- spreadsheet output fits naturally
- transcription can return text plus optional segment metadata
- speech generation can return audio artifacts the same way spreadsheets return files
- future routes like `POST /audio/transcriptions` can become thin wrappers over the same backend model

## Option 1: Structured Extract, Gateway Renders Files

### Summary

The model extracts structured data. The gateway renders CSV and XLSX deterministically.

This is the cleanest fit for the current gateway architecture.

### Request Sketch

```json
{
  "kind": "spreadsheet_extraction",
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "inputs": [
    {
      "type": "text",
      "text": "Extract this invoice into a workbook."
    },
    {
      "type": "image_url",
      "url": "data:image/png;base64,...",
      "detail": "high"
    }
  ],
  "requested_outputs": [
    {
      "type": "spreadsheet",
      "format": "xlsx",
      "filename": "invoice.xlsx",
      "schema": {
        "sheets": [
          {
            "name": "line_items",
            "columns": [
              { "key": "description", "type": "string", "required": true },
              { "key": "quantity", "type": "number" },
              { "key": "unit_price", "type": "number" },
              { "key": "total", "type": "number" }
            ]
          }
        ]
      }
    },
    {
      "type": "spreadsheet",
      "format": "csv",
      "filename": "invoice.csv"
    },
    {
      "type": "text",
      "name": "summary"
    }
  ]
}
```

### Result Sketch

```json
{
  "id": "op_123",
  "kind": "spreadsheet_extraction",
  "status": "completed",
  "result": {
    "text": "Parsed 18 line items.",
    "json": {
      "workbook": {
        "sheets": [
          {
            "name": "line_items",
            "rows": [
              {
                "description": "Widget A",
                "quantity": 2,
                "unit_price": 19.99,
                "total": 39.98
              }
            ]
          }
        ]
      }
    },
    "artifacts": [
      {
        "id": "art_1",
        "kind": "spreadsheet",
        "format": "xlsx",
        "mime_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "filename": "invoice.xlsx",
        "download_url": "/artifacts/art_1"
      },
      {
        "id": "art_2",
        "kind": "spreadsheet",
        "format": "csv",
        "mime_type": "text/csv",
        "filename": "invoice.csv",
        "download_url": "/artifacts/art_2"
      }
    ]
  }
}
```

### Pros

- best fit for the current thin-proxy design
- deterministic file generation in the gateway
- easier to validate, test, and retry
- cleaner multi-provider future because file rendering is not provider-specific
- same pattern extends well to speech-to-text because transcripts are structured text data first

### Cons

- gateway must own CSV and XLSX rendering logic
- workbook features must be explicitly implemented
- complex spreadsheet formatting is not naturally produced by the model

### Best Use

Use this when the real problem is extraction, normalization, and dependable artifact output.

## Option 2: Provider Tool Run, Gateway Brokers Artifacts

### Summary

The provider creates the file upstream. The gateway captures provider-generated artifacts and exposes them through its own artifact layer.

This is strongest when you want real generated workbooks rather than just extracted tables.

### Request Sketch

```json
{
  "kind": "spreadsheet_extraction",
  "provider": "openai",
  "model": "gpt-5.4-mini",
  "inputs": [
    {
      "type": "text",
      "text": "Create both an XLSX workbook and a CSV from this receipt."
    },
    {
      "type": "image_url",
      "url": "data:image/png;base64,...",
      "detail": "high"
    }
  ],
  "requested_outputs": [
    {
      "type": "spreadsheet",
      "format": "xlsx",
      "filename": "receipt.xlsx"
    },
    {
      "type": "spreadsheet",
      "format": "csv",
      "filename": "receipt.csv"
    },
    {
      "type": "text",
      "name": "summary"
    }
  ],
  "tooling": {
    "code_interpreter": {
      "container": {
        "type": "auto",
        "memory_limit": "4g"
      }
    }
  }
}
```

### Result Sketch

```json
{
  "id": "op_456",
  "kind": "spreadsheet_extraction",
  "status": "completed",
  "result": {
    "text": "Created workbook and CSV.",
    "artifacts": [
      {
        "id": "art_10",
        "kind": "spreadsheet",
        "format": "xlsx",
        "mime_type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "filename": "receipt.xlsx",
        "download_url": "/artifacts/art_10"
      },
      {
        "id": "art_11",
        "kind": "spreadsheet",
        "format": "csv",
        "mime_type": "text/csv",
        "filename": "receipt.csv",
        "download_url": "/artifacts/art_11"
      }
    ]
  },
  "debug": {
    "provider_response_id": "resp_...",
    "provider_container_id": "cntr_..."
  }
}
```

### Pros

- richer workbook output
- provider can generate files directly
- better for charts, formulas, and provider-side post-processing
- less gateway-side file rendering logic

### Cons

- more stateful and operationally heavier
- depends on provider-specific tool behavior
- file retrieval is a second-step workflow, not a normal chat response
- gateway should copy artifacts to its own storage immediately rather than expose provider handles directly
- weaker multi-provider portability

### Best Use

Use this when model-generated spreadsheets are a product feature, not just a transport format.

## Audio Implications

The audio requirement pushes toward the `operations` model even if spreadsheets did not.

### Speech-to-Text

Transcription should fit naturally as:

```json
{
  "kind": "transcription",
  "inputs": [
    {
      "type": "audio",
      "format": "wav",
      "source": "upload"
    }
  ],
  "requested_outputs": [
    { "type": "text", "name": "transcript" },
    { "type": "json", "name": "segments" }
  ]
}
```

Natural result fields:

- `result.text`
- `result.segments`
- `result.language`
- `result.speakers`

This fits Option 1 especially well because transcripts are already structured results.

### Text-to-Speech

Speech generation should look like artifact generation:

```json
{
  "kind": "speech_generation",
  "inputs": [
    {
      "type": "text",
      "text": "Welcome to the gateway demo."
    }
  ],
  "requested_outputs": [
    {
      "type": "audio",
      "format": "mp3",
      "voice": "alloy",
      "filename": "welcome.mp3"
    }
  ]
}
```

Result:

- `result.artifacts[]` contains audio files
- optional `result.text` can echo normalized spoken text

### Architectural Effect

Audio strengthens the case for:

- separating operations from `/chat`
- representing files and media as artifacts
- avoiding route contracts that sometimes return JSON and sometimes return raw bytes

## Recommendation

Preferred starting path:

1. adopt the shared `operations` and `artifacts` contract
2. implement spreadsheet support with Option 1 first
3. keep Option 2 available as a backend strategy if richer workbook generation becomes necessary
4. design speech-to-text and text-to-speech on the same operation model

Reasoning:

- Option 1 fits the current gateway best
- it keeps the public contract stable while leaving room for richer provider-specific execution later
- it avoids committing the public API to OpenAI-specific artifact semantics too early
- it makes audio expansion cleaner

## Decision Questions

Before implementation, decide:

1. Should `/chat` remain strictly conversational, with all file and audio work moved to `/operations`?
2. Do we want the gateway to own CSV and XLSX rendering logic?
3. Do we need provider-generated workbooks soon, or is deterministic rendering enough?
4. Should artifact storage be ephemeral download-only, or retained for a period of time?
5. For speech-to-text, do we need timestamps and diarization in v1?
6. For text-to-speech, do we need synchronous byte responses, or are artifact downloads sufficient?

## External References

- [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)
- [OpenAI web search](https://developers.openai.com/api/docs/guides/tools-web-search)
- [OpenAI reasoning](https://developers.openai.com/api/docs/guides/reasoning)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [OpenAI Code Interpreter](https://developers.openai.com/api/docs/guides/tools-code-interpreter)
- [OpenAI container files](https://developers.openai.com/api/reference/resources/containers/subresources/files)
- [OpenAI models overview](https://developers.openai.com/api/docs/models)
