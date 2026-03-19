'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DEFAULT_PROVIDER = 'openai';
const SUPPORTED_PROVIDERS = new Set([DEFAULT_PROVIDER]);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_API_BASE_URL = process.env.OPENAI_API_BASE_URL || 'https://api.openai.com/v1';
const DEFAULT_MODEL = process.env.DEFAULT_MODEL || 'gpt-4.1-mini';
const ALLOWED_MODELS = new Set(
  (process.env.ALLOWED_MODELS || DEFAULT_MODEL)
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);
const MAX_INPUT_CHARS = Number(process.env.MAX_INPUT_CHARS || 8000);
const MAX_OUTPUT_TOKENS = Number(process.env.MAX_OUTPUT_TOKENS || 600);
const PUBLIC_DIR = path.join(__dirname, 'public');
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || '*')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'application/javascript; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }]
]);

function buildCorsHeaders(request) {
  const origin = request.headers.origin;

  if (!origin) {
    return {};
  }

  if (ALLOWED_ORIGINS.has('*')) {
    return {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type'
    };
  }

  if (!ALLOWED_ORIGINS.has(origin)) {
    return {};
  }

  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'Origin'
  };
}

function sendJson(request, response, statusCode, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    ...buildCorsHeaders(request),
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  });
  response.end(body);
}

function sendText(request, response, statusCode, body) {
  response.writeHead(statusCode, {
    ...buildCorsHeaders(request),
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  });
  response.end(body);
}

function sendStatic(request, response, pathname) {
  const match = STATIC_FILES.get(pathname);
  if (!match) {
    sendText(request, response, 404, 'Not found');
    return;
  }

  const filePath = path.join(PUBLIC_DIR, match.file);
  const body = fs.readFileSync(filePath);
  response.writeHead(200, {
    ...buildCorsHeaders(request),
    'content-type': match.type,
    'content-length': body.length,
    'cache-control': 'no-store'
  });
  response.end(body);
}

function handleChatPreflight(request, response) {
  const corsHeaders = buildCorsHeaders(request);

  if (request.headers.origin && !corsHeaders['access-control-allow-origin']) {
    sendText(request, response, 403, 'Origin not allowed');
    return;
  }

  response.writeHead(204, {
    ...corsHeaders,
    'content-length': 0
  });
  response.end();
}

function parseJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';

    request.on('data', (chunk) => {
      body += chunk.toString('utf8');
      if (body.length > MAX_INPUT_CHARS * 2) {
        reject(new Error('Request body too large'));
        request.destroy();
      }
    });

    request.on('end', () => {
      if (!body) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });

    request.on('error', reject);
  });
}

function normalizeMessage(value) {
  if (typeof value !== 'string') {
    return '';
  }

  return value.trim();
}

function buildUserIdentifier(rawId) {
  if (typeof rawId !== 'string' || !rawId.trim()) {
    return undefined;
  }

  return crypto.createHash('sha256').update(rawId.trim()).digest('hex');
}

function extractResponseText(upstreamJson) {
  if (!upstreamJson || typeof upstreamJson !== 'object') {
    return '';
  }

  if (typeof upstreamJson.output_text === 'string' && upstreamJson.output_text) {
    return upstreamJson.output_text;
  }

  if (!Array.isArray(upstreamJson.output)) {
    return '';
  }

  let text = '';

  for (const item of upstreamJson.output) {
    if (!item || typeof item !== 'object' || !Array.isArray(item.content)) {
      continue;
    }

    for (const contentItem of item.content) {
      if (!contentItem || typeof contentItem !== 'object') {
        continue;
      }

      if (typeof contentItem.text === 'string') {
        text += contentItem.text;
      }
    }
  }

  return text;
}

function validateChatPayload(payload) {
  const message = normalizeMessage(payload.message);
  const provider =
    typeof payload.provider === 'string' && payload.provider.trim()
      ? payload.provider.trim().toLowerCase()
      : DEFAULT_PROVIDER;
  const model = typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : DEFAULT_MODEL;
  const stream = Boolean(payload.stream);
  const conversationId =
    typeof payload.conversation_id === 'string' && payload.conversation_id.trim()
      ? payload.conversation_id.trim()
      : undefined;
  const previousResponseId =
    typeof payload.previous_response_id === 'string' && payload.previous_response_id.trim()
      ? payload.previous_response_id.trim()
      : undefined;

  if (!message) {
    return { error: 'message is required' };
  }

  if (message.length > MAX_INPUT_CHARS) {
    return { error: `message exceeds ${MAX_INPUT_CHARS} characters` };
  }

  if (!SUPPORTED_PROVIDERS.has(provider)) {
    return { error: `provider is not supported: ${provider}` };
  }

  if (!ALLOWED_MODELS.has(model)) {
    return { error: 'model is not allowed' };
  }

  return {
    value: {
      provider,
      message,
      model,
      stream,
      conversationId,
      previousResponseId
    }
  };
}

async function callOpenAiChat({ message, model, stream, conversationId, previousResponseId, requestId }) {
  if (!OPENAI_API_KEY) {
    const error = new Error('OPENAI_API_KEY is not configured');
    error.statusCode = 500;
    throw error;
  }

  const safetyIdentifier = buildUserIdentifier(conversationId);
  const payload = {
    model,
    input: message,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    stream
  };

  if (safetyIdentifier) {
    payload.safety_identifier = safetyIdentifier;
  }

  if (previousResponseId) {
    payload.previous_response_id = previousResponseId;
  }

  const upstreamResponse = await fetch(`${OPENAI_API_BASE_URL}/responses`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${OPENAI_API_KEY}`,
      'content-type': 'application/json',
      'x-request-id': requestId
    },
    body: JSON.stringify(payload)
  });

  return upstreamResponse;
}

async function callProviderChat(requestPayload, requestId) {
  switch (requestPayload.provider) {
    case 'openai':
      return callOpenAiChat({ ...requestPayload, requestId });
    default: {
      const error = new Error(`provider is not implemented: ${requestPayload.provider}`);
      error.statusCode = 501;
      throw error;
    }
  }
}

async function handleNonStreamingChat(request, response, requestPayload, requestId) {
  const upstreamResponse = await callProviderChat({ ...requestPayload, stream: false }, requestId);
  const upstreamJson = await upstreamResponse.json().catch(() => null);

  if (!upstreamResponse.ok) {
    const message =
      upstreamJson && typeof upstreamJson.error?.message === 'string'
        ? upstreamJson.error.message
        : 'OpenAI request failed';
    sendJson(request, response, upstreamResponse.status, {
      error: message,
      request_id: requestId
    });
    return;
  }

  sendJson(request, response, 200, {
    response: extractResponseText(upstreamJson),
    request_id: requestId,
    provider: requestPayload.provider,
    model: upstreamJson.model || requestPayload.model,
    response_id: upstreamJson.id || null,
    previous_response_id: upstreamJson.previous_response_id || requestPayload.previousResponseId || null,
    conversation_id: requestPayload.conversationId || null
  });
}

async function handleStreamingChat(request, response, requestPayload, requestId) {
  const upstreamResponse = await callProviderChat({ ...requestPayload, stream: true }, requestId);

  if (!upstreamResponse.ok || !upstreamResponse.body) {
    const upstreamJson = await upstreamResponse.json().catch(() => null);
    const message =
      upstreamJson && typeof upstreamJson.error?.message === 'string'
        ? upstreamJson.error.message
        : 'OpenAI streaming request failed';
    sendJson(request, response, upstreamResponse.status || 502, {
      error: message,
      request_id: requestId
    });
    return;
  }

  response.writeHead(200, {
    ...buildCorsHeaders(request),
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
    'x-request-id': requestId,
    'x-provider': requestPayload.provider,
    'x-model': requestPayload.model
  });

  const reader = upstreamResponse.body.getReader();
  const decoder = new TextDecoder();

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    response.write(decoder.decode(value, { stream: true }));
  }

  response.end();
}

async function handleChat(request, response) {
  const requestId = crypto.randomUUID();

  try {
    const payload = await parseJson(request);
    const validation = validateChatPayload(payload);

    if (validation.error) {
      sendJson(request, response, 400, {
        error: validation.error,
        request_id: requestId
      });
      return;
    }

    if (validation.value.stream) {
      await handleStreamingChat(request, response, validation.value, requestId);
      return;
    }

    await handleNonStreamingChat(request, response, validation.value, requestId);
  } catch (error) {
    const statusCode = error.statusCode || (error.message === 'Request body too large' ? 413 : 500);
    console.error('chat_error', {
      request_id: requestId,
      message: error.message
    });
    sendJson(request, response, statusCode, {
      error: error.message || 'Unexpected server error',
      request_id: requestId
    });
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);

  if (request.method === 'GET' && url.pathname === '/health') {
    sendJson(request, response, 200, {
      ok: true,
      service: 'llm-gateway'
    });
    return;
  }

  if (request.method === 'OPTIONS' && url.pathname === '/chat') {
    handleChatPreflight(request, response);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/chat') {
    await handleChat(request, response);
    return;
  }

  if (request.method === 'GET') {
    sendStatic(request, response, url.pathname);
    return;
  }

  sendText(request, response, 404, 'Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});
