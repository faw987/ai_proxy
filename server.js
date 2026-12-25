'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const { MODEL_REGISTRY } = require('./model-registry');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_API_BASE_URL = process.env.OPENAI_API_BASE_URL || 'https://api.openai.com/v1';
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const ANTHROPIC_API_BASE_URL = process.env.ANTHROPIC_API_BASE_URL || 'https://api.anthropic.com/v1';
const ANTHROPIC_API_VERSION = process.env.ANTHROPIC_API_VERSION || '2023-06-01';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_API_BASE_URL = process.env.GEMINI_API_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
const MAX_INPUT_CHARS = Number(process.env.MAX_INPUT_CHARS || 8000);
const MAX_REQUEST_BYTES = Number(process.env.MAX_REQUEST_BYTES || 25 * 1024 * 1024);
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

function parseModelIdList(rawValue) {
  const source = rawValue || '';
  return new Set(source.split(',').map((value) => value.trim()).filter(Boolean));
}

function normalizeProviderName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return '';
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === 'google') {
    return 'gemini';
  }

  return normalized;
}

function parseAllowedModels(rawValue, providerCatalog, fallbackModel) {
  const configuredModels = rawValue
    ? parseModelIdList(rawValue)
    : new Set(Object.keys(providerCatalog.models));

  if (fallbackModel) {
    configuredModels.add(fallbackModel);
  }

  return new Set(
    [...configuredModels].filter((model) => providerCatalog.models[model]?.status === 'active')
  );
}

function buildProviderConfig({
  providerId,
  apiKey,
  baseUrl,
  apiVersion,
  defaultModel,
  allowedModels
}) {
  const catalog = MODEL_REGISTRY[providerId];

  return {
    ...catalog,
    apiKey,
    baseUrl,
    ...(apiVersion ? { apiVersion } : {}),
    defaultModel,
    allowedModels: parseAllowedModels(allowedModels, catalog, defaultModel),
    supportsPreviousResponseId: providerId === 'openai',
    supportsStreaming: providerId === 'openai'
  };
}

const PROVIDER_CONFIG = {
  openai: buildProviderConfig({
    providerId: 'openai',
    apiKey: OPENAI_API_KEY,
    baseUrl: OPENAI_API_BASE_URL,
    defaultModel: process.env.OPENAI_DEFAULT_MODEL || process.env.DEFAULT_MODEL || MODEL_REGISTRY.openai.default_model,
    allowedModels: process.env.OPENAI_ALLOWED_MODELS || process.env.ALLOWED_MODELS
  }),
  anthropic: buildProviderConfig({
    providerId: 'anthropic',
    apiKey: ANTHROPIC_API_KEY,
    baseUrl: ANTHROPIC_API_BASE_URL,
    apiVersion: ANTHROPIC_API_VERSION,
    defaultModel: process.env.ANTHROPIC_DEFAULT_MODEL || MODEL_REGISTRY.anthropic.default_model,
    allowedModels: process.env.ANTHROPIC_ALLOWED_MODELS
  }),
  gemini: buildProviderConfig({
    providerId: 'gemini',
    apiKey: GEMINI_API_KEY,
    baseUrl: GEMINI_API_BASE_URL,
    defaultModel: process.env.GEMINI_DEFAULT_MODEL || MODEL_REGISTRY.gemini.default_model,
    allowedModels: process.env.GEMINI_ALLOWED_MODELS
  })
};

const DEFAULT_PROVIDER = PROVIDER_CONFIG[normalizeProviderName(process.env.DEFAULT_PROVIDER)]
  ? normalizeProviderName(process.env.DEFAULT_PROVIDER)
  : 'openai';
const SUPPORTED_PROVIDERS = new Set(Object.keys(PROVIDER_CONFIG));
const OPENAI_INPUT_ROLES = new Set(['user', 'system', 'developer', 'assistant']);
const OPENAI_IMAGE_DETAIL_LEVELS = new Set(['auto', 'low', 'high', 'original']);
const OPENAI_IMAGE_GENERATION_ACTIONS = new Set(['auto', 'generate', 'edit']);
const OPENAI_IMAGE_GENERATION_BACKGROUNDS = new Set(['auto', 'transparent', 'opaque']);
const OPENAI_IMAGE_GENERATION_INPUT_FIDELITIES = new Set(['low', 'high']);
const OPENAI_IMAGE_GENERATION_MODERATION_LEVELS = new Set(['auto', 'low']);
const OPENAI_IMAGE_GENERATION_OUTPUT_FORMATS = new Set(['png', 'webp', 'jpeg']);
const OPENAI_IMAGE_GENERATION_QUALITIES = new Set(['auto', 'low', 'medium', 'high']);
const OPENAI_IMAGE_GENERATION_SIZES = new Set(['auto', '1024x1024', '1024x1536', '1536x1024']);
const OPENAI_WEB_SEARCH_CONTEXT_SIZES = new Set(['low', 'medium', 'high']);
const OPENAI_WEB_SEARCH_RETURN_TOKEN_BUDGETS = new Set(['default', 'unlimited']);
const OPENAI_WEB_SEARCH_CONFIG_KEYS = new Set([
  'type',
  'enabled',
  'search_context_size',
  'user_location',
  'filters',
  'external_web_access',
  'return_token_budget',
  'include_sources'
]);

function buildCorsHeaders(request) {
  const origin = request.headers.origin;

  if (!origin) {
    return {};
  }

  if (ALLOWED_ORIGINS.has('*')) {
    return {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type'
    };
  }

  if (!ALLOWED_ORIGINS.has(origin)) {
    return {};
  }

  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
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

function serializeModelForDiscovery(model, provider) {
  return {
    id: model.id,
    display_name: model.display_name,
    status: model.status,
    ...(model.model_type ? { model_type: model.model_type } : {}),
    ...(model.snapshot ? { snapshot: model.snapshot } : {}),
    ...(model.description ? { description: model.description } : {}),
    ...(model.context_window ? { context_window: model.context_window } : {}),
    ...(model.max_input_tokens ? { max_input_tokens: model.max_input_tokens } : {}),
    ...(model.max_output_tokens ? { max_output_tokens: model.max_output_tokens } : {}),
    input_modalities: model.input_modalities || [],
    output_modalities: model.output_modalities || [],
    supported_endpoints: model.supported_endpoints || (provider.transport?.endpoint ? [provider.transport.endpoint] : []),
    capabilities: model.capabilities || {},
    ...(model.reasoning ? { reasoning: model.reasoning } : {})
  };
}

function getAvailableModels(providerId) {
  const provider = MODEL_REGISTRY[providerId];
  const providerConfig = PROVIDER_CONFIG[providerId];

  return Object.values(provider.models)
    .filter((model) => model.status === 'active' && providerConfig.allowedModels.has(model.id))
    .map((model) => serializeModelForDiscovery(model, provider));
}

function buildProviderDiscoveryPayload() {
  return {
    providers: Object.values(MODEL_REGISTRY).map((provider) => ({
      id: provider.id,
      display_name: provider.display_name,
      default_model: PROVIDER_CONFIG[provider.id].defaultModel,
      models_url: `/providers/${provider.id}/models`
    }))
  };
}

function buildProviderModelsDiscoveryPayload(providerId) {
  const provider = MODEL_REGISTRY[providerId];
  return {
    provider: provider.id,
    display_name: provider.display_name,
    default_model: PROVIDER_CONFIG[providerId].defaultModel,
    models: getAvailableModels(providerId)
  };
}

function handleProviderModels(request, response, rawProviderId) {
  let providerId;

  try {
    providerId = normalizeProviderName(decodeURIComponent(rawProviderId));
  } catch {
    sendJson(request, response, 404, { error: 'provider not found' });
    return;
  }

  if (!SUPPORTED_PROVIDERS.has(providerId)) {
    sendJson(request, response, 404, { error: 'provider not found' });
    return;
  }

  sendJson(request, response, 200, buildProviderModelsDiscoveryPayload(providerId));
}

function parseJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let bodyBytes = 0;

    request.on('data', (chunk) => {
      bodyBytes += chunk.length;
      if (bodyBytes > MAX_REQUEST_BYTES) {
        reject(new Error('Request body too large'));
        request.destroy();
        return;
      }

      body += chunk.toString('utf8');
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

function normalizeOptionalString(value) {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim();
  return normalized || undefined;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeEnumValue(value, allowedValues, fieldName) {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  if (!allowedValues.has(normalized)) {
    throw new Error(`${fieldName} is invalid`);
  }

  return normalized;
}

function normalizeIntegerInRange(value, minimum, maximum, fieldName) {
  if (value === undefined) {
    return undefined;
  }

  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${fieldName} must be an integer between ${minimum} and ${maximum}`);
  }

  return value;
}

function normalizeDomainList(value, fieldName) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new Error(`${fieldName} must be a non-empty array with at most 100 domains`);
  }

  return value.map((domain, index) => {
    if (typeof domain !== 'string' || !domain.trim()) {
      throw new Error(`${fieldName}[${index}] must be a non-empty string`);
    }

    const normalized = domain.trim();
    if (normalized.includes('://') || normalized.includes('/')) {
      throw new Error(`${fieldName}[${index}] must be a domain without a URL scheme or path`);
    }

    return normalized;
  });
}

function normalizeWebSearchConfig(value) {
  if (value === false || value === undefined || value === null) {
    return undefined;
  }

  if (!isPlainObject(value)) {
    throw new Error('tools.web_search must be an object');
  }

  if (value.type !== undefined && value.type !== 'web_search') {
    throw new Error('tools.web_search.type must be web_search');
  }

  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    throw new Error('tools.web_search.enabled must be a boolean');
  }

  if (value.enabled === false) {
    return undefined;
  }

  const config = {};
  const searchContextSize = normalizeEnumValue(
    value.search_context_size,
    OPENAI_WEB_SEARCH_CONTEXT_SIZES,
    'tools.web_search.search_context_size'
  );
  if (searchContextSize) {
    config.search_context_size = searchContextSize;
  }

  if (value.user_location !== undefined) {
    if (!isPlainObject(value.user_location) || value.user_location.type !== 'approximate') {
      throw new Error('tools.web_search.user_location.type must be approximate');
    }

    const location = { type: 'approximate' };
    for (const field of ['country', 'city', 'region', 'timezone']) {
      const normalized = normalizeOptionalString(value.user_location[field]);
      if (normalized) {
        location[field] = normalized;
      }
    }
    config.user_location = location;
  }

  if (value.filters !== undefined) {
    if (!isPlainObject(value.filters)) {
      throw new Error('tools.web_search.filters must be an object');
    }

    const filters = {};
    if (value.filters.allowed_domains !== undefined) {
      filters.allowed_domains = normalizeDomainList(
        value.filters.allowed_domains,
        'tools.web_search.filters.allowed_domains'
      );
    }
    if (value.filters.blocked_domains !== undefined) {
      filters.blocked_domains = normalizeDomainList(
        value.filters.blocked_domains,
        'tools.web_search.filters.blocked_domains'
      );
    }
    if (Object.keys(filters).length > 0) {
      config.filters = filters;
    }
  }

  if (value.external_web_access !== undefined) {
    if (typeof value.external_web_access !== 'boolean') {
      throw new Error('tools.web_search.external_web_access must be a boolean');
    }
    config.external_web_access = value.external_web_access;
  }

  const returnTokenBudget = normalizeEnumValue(
    value.return_token_budget,
    OPENAI_WEB_SEARCH_RETURN_TOKEN_BUDGETS,
    'tools.web_search.return_token_budget'
  );
  if (returnTokenBudget) {
    config.return_token_budget = returnTokenBudget;
  }

  if (value.include_sources !== undefined) {
    if (typeof value.include_sources !== 'boolean') {
      throw new Error('tools.web_search.include_sources must be a boolean');
    }
    config.include_sources = value.include_sources;
  }

  return config;
}

function normalizeToolsConfig(value, provider, modelDefinition) {
  if (value === undefined || value === null) {
    return undefined;
  }

  let webSearchValue;

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return undefined;
    }

    if (value.length !== 1 || !isPlainObject(value[0]) || value[0].type !== 'web_search') {
      throw new Error('tools currently supports only one web_search tool');
    }

    webSearchValue = value[0];
  } else if (isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, 'web_search')) {
    const unsupportedKeys = Object.keys(value).filter((key) => key !== 'web_search');
    if (unsupportedKeys.length > 0) {
      throw new Error(`unsupported tools: ${unsupportedKeys.join(', ')}`);
    }
    webSearchValue = value.web_search;
  } else if (isPlainObject(value)) {
    const unsupportedKeys = Object.keys(value).filter((key) => !OPENAI_WEB_SEARCH_CONFIG_KEYS.has(key));
    if (unsupportedKeys.length > 0) {
      throw new Error(`unsupported tools: ${unsupportedKeys.join(', ')}`);
    }
    webSearchValue = value;
  } else {
    throw new Error('tools must be an array or object');
  }

  const webSearch = normalizeWebSearchConfig(webSearchValue);
  if (!webSearch) {
    return undefined;
  }

  if (provider !== 'openai' || !modelDefinition?.capabilities?.web_search) {
    throw new Error(`web_search is not supported for provider/model: ${provider}/${modelDefinition?.id || 'unknown'}`);
  }

  return { webSearch };
}

function normalizeReasoningConfig(value, provider, modelDefinition) {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (!isPlainObject(value)) {
    throw new Error('reasoning must be an object');
  }

  if (provider !== 'openai' || !modelDefinition?.reasoning) {
    throw new Error(`reasoning is not supported for provider/model: ${provider}/${modelDefinition?.id || 'unknown'}`);
  }

  const config = {};
  const supported = modelDefinition.reasoning;
  const effort = normalizeEnumValue(
    value.effort,
    new Set(supported.efforts || []),
    `reasoning.effort for ${modelDefinition.id}`
  );
  if (effort) {
    config.effort = effort;
  }

  const mode = normalizeEnumValue(
    value.mode,
    new Set(supported.modes || []),
    `reasoning.mode for ${modelDefinition.id}`
  );
  if (mode) {
    config.mode = mode;
  }

  const summary = normalizeEnumValue(
    value.summary,
    new Set(supported.summaries || []),
    `reasoning.summary for ${modelDefinition.id}`
  );
  if (summary) {
    config.summary = summary;
  }

  return Object.keys(config).length > 0 ? config : undefined;
}

function normalizeOpenAiInputContentPart(part, pathLabel, stats) {
  if (!isPlainObject(part)) {
    throw new Error(`${pathLabel} must be an object`);
  }

  const partType = normalizeOptionalString(part.type);
  if (!partType) {
    throw new Error(`${pathLabel}.type is required`);
  }

  if (partType === 'text' || partType === 'input_text') {
    const text = normalizeMessage(part.text);
    if (!text) {
      throw new Error(`${pathLabel}.text is required`);
    }

    stats.textLength += text.length;
    return {
      type: 'input_text',
      text
    };
  }

  if (partType === 'image' || partType === 'input_image') {
    const imageUrl = normalizeOptionalString(part.image_url);
    const fileId = normalizeOptionalString(part.file_id);

    if (!imageUrl && !fileId) {
      throw new Error(`${pathLabel} requires image_url or file_id`);
    }

    if (imageUrl && fileId) {
      throw new Error(`${pathLabel} accepts either image_url or file_id, not both`);
    }

    const detail = normalizeEnumValue(part.detail, OPENAI_IMAGE_DETAIL_LEVELS, `${pathLabel}.detail`);
    stats.hasImageInput = true;

    return {
      type: 'input_image',
      ...(imageUrl ? { image_url: imageUrl } : { file_id: fileId }),
      ...(detail ? { detail } : {})
    };
  }

  throw new Error(`${pathLabel}.type is not supported`);
}

function normalizeOpenAiInput(payload) {
  const message = normalizeMessage(payload.message);

  if (payload.input === undefined || payload.input === null) {
    if (!message) {
      throw new Error('message is required');
    }

    return {
      input: message,
      message,
      textLength: message.length,
      hasImageInput: false
    };
  }

  if (message) {
    throw new Error('send either message or input, not both');
  }

  if (typeof payload.input === 'string') {
    const inputText = normalizeMessage(payload.input);
    if (!inputText) {
      throw new Error('input must not be empty');
    }

    return {
      input: inputText,
      message: inputText,
      textLength: inputText.length,
      hasImageInput: false
    };
  }

  if (!Array.isArray(payload.input) || payload.input.length === 0) {
    throw new Error('input must be a non-empty string or array');
  }

  const stats = {
    textLength: 0,
    hasImageInput: false
  };

  const input = payload.input.map((item, itemIndex) => {
    const pathLabel = `input[${itemIndex}]`;
    if (!isPlainObject(item)) {
      throw new Error(`${pathLabel} must be an object`);
    }

    const itemType = normalizeOptionalString(item.type);
    if (itemType && itemType !== 'message') {
      throw new Error(`${pathLabel}.type is not supported`);
    }

    const role = normalizeOptionalString(item.role) || 'user';
    if (!OPENAI_INPUT_ROLES.has(role)) {
      throw new Error(`${pathLabel}.role is invalid`);
    }

    if (typeof item.content === 'string') {
      const contentText = normalizeMessage(item.content);
      if (!contentText) {
        throw new Error(`${pathLabel}.content must not be empty`);
      }

      stats.textLength += contentText.length;
      return {
        role,
        content: contentText
      };
    }

    if (!Array.isArray(item.content) || item.content.length === 0) {
      throw new Error(`${pathLabel}.content must be a non-empty string or array`);
    }

    return {
      role,
      content: item.content.map((part, partIndex) =>
        normalizeOpenAiInputContentPart(part, `${pathLabel}.content[${partIndex}]`, stats)
      )
    };
  });

  return {
    input,
    message: deriveTextMessageFromInput(input),
    textLength: stats.textLength,
    hasImageInput: stats.hasImageInput
  };
}

function deriveTextMessageFromInput(input) {
  if (!Array.isArray(input)) {
    return null;
  }

  const fragments = [];

  for (const item of input) {
    if (!item || typeof item !== 'object' || item.role !== 'user') {
      return null;
    }

    if (typeof item.content === 'string') {
      fragments.push(item.content);
      continue;
    }

    if (!Array.isArray(item.content)) {
      return null;
    }

    for (const part of item.content) {
      if (!part || typeof part !== 'object' || part.type !== 'input_text' || typeof part.text !== 'string') {
        return null;
      }

      fragments.push(part.text);
    }
  }

  const text = fragments.join('\n\n').trim();
  return text || null;
}

function normalizeImageGenerationConfig(value) {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (!isPlainObject(value)) {
    throw new Error('image_generation must be an object');
  }

  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    throw new Error('image_generation.enabled must be a boolean');
  }

  if (value.enabled === false) {
    return undefined;
  }

  const config = {};

  if (value.force !== undefined) {
    if (typeof value.force !== 'boolean') {
      throw new Error('image_generation.force must be a boolean');
    }

    if (value.force) {
      config.force = true;
    }
  }

  const model = normalizeOptionalString(value.model);
  if (model) {
    config.model = model;
  }

  const action = normalizeEnumValue(value.action, OPENAI_IMAGE_GENERATION_ACTIONS, 'image_generation.action');
  if (action) {
    config.action = action;
  }

  const background = normalizeEnumValue(
    value.background,
    OPENAI_IMAGE_GENERATION_BACKGROUNDS,
    'image_generation.background'
  );
  if (background) {
    config.background = background;
  }

  const inputFidelity = normalizeEnumValue(
    value.input_fidelity,
    OPENAI_IMAGE_GENERATION_INPUT_FIDELITIES,
    'image_generation.input_fidelity'
  );
  if (inputFidelity) {
    config.input_fidelity = inputFidelity;
  }

  const moderation = normalizeEnumValue(
    value.moderation,
    OPENAI_IMAGE_GENERATION_MODERATION_LEVELS,
    'image_generation.moderation'
  );
  if (moderation) {
    config.moderation = moderation;
  }

  const outputFormat = normalizeEnumValue(
    value.output_format,
    OPENAI_IMAGE_GENERATION_OUTPUT_FORMATS,
    'image_generation.output_format'
  );
  if (outputFormat) {
    config.output_format = outputFormat;
  }

  const quality = normalizeEnumValue(
    value.quality,
    OPENAI_IMAGE_GENERATION_QUALITIES,
    'image_generation.quality'
  );
  if (quality) {
    config.quality = quality;
  }

  const size = normalizeEnumValue(value.size, OPENAI_IMAGE_GENERATION_SIZES, 'image_generation.size');
  if (size) {
    config.size = size;
  }

  const partialImages = normalizeIntegerInRange(
    value.partial_images,
    0,
    3,
    'image_generation.partial_images'
  );
  if (partialImages !== undefined) {
    config.partial_images = partialImages;
  }

  if (value.output_compression !== undefined) {
    if (!Number.isInteger(value.output_compression) || value.output_compression < 0 || value.output_compression > 100) {
      throw new Error('image_generation.output_compression must be an integer between 0 and 100');
    }

    config.output_compression = value.output_compression;
  }

  return config;
}

function buildOpenAiImageGenerationTool(config) {
  return {
    type: 'image_generation',
    ...(config.model ? { model: config.model } : {}),
    ...(config.action ? { action: config.action } : {}),
    ...(config.background ? { background: config.background } : {}),
    ...(config.input_fidelity ? { input_fidelity: config.input_fidelity } : {}),
    ...(config.moderation ? { moderation: config.moderation } : {}),
    ...(config.output_compression !== undefined ? { output_compression: config.output_compression } : {}),
    ...(config.output_format ? { output_format: config.output_format } : {}),
    ...(config.partial_images !== undefined ? { partial_images: config.partial_images } : {}),
    ...(config.quality ? { quality: config.quality } : {}),
    ...(config.size ? { size: config.size } : {})
  };
}

function buildOpenAiWebSearchTool(config) {
  return {
    type: 'web_search',
    ...(config.search_context_size ? { search_context_size: config.search_context_size } : {}),
    ...(config.user_location ? { user_location: config.user_location } : {}),
    ...(config.filters ? { filters: config.filters } : {}),
    ...(config.external_web_access !== undefined
      ? { external_web_access: config.external_web_access }
      : {}),
    ...(config.return_token_budget ? { return_token_budget: config.return_token_budget } : {})
  };
}

function buildOpenAiTools({ imageGeneration, tools }) {
  const upstreamTools = [];

  if (tools?.webSearch) {
    upstreamTools.push(buildOpenAiWebSearchTool(tools.webSearch));
  }

  if (imageGeneration) {
    upstreamTools.push(buildOpenAiImageGenerationTool(imageGeneration));
  }

  return upstreamTools;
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

function extractOpenAiResponseCitations(upstreamJson) {
  if (!upstreamJson || typeof upstreamJson !== 'object' || !Array.isArray(upstreamJson.output)) {
    return [];
  }

  const citations = [];
  const seen = new Set();

  for (const item of upstreamJson.output) {
    if (!item || typeof item !== 'object' || !Array.isArray(item.content)) {
      continue;
    }

    for (const contentItem of item.content) {
      if (!contentItem || typeof contentItem !== 'object' || !Array.isArray(contentItem.annotations)) {
        continue;
      }

      for (const annotation of contentItem.annotations) {
        if (
          !annotation ||
          typeof annotation !== 'object' ||
          annotation.type !== 'url_citation' ||
          typeof annotation.url !== 'string' ||
          !annotation.url
        ) {
          continue;
        }

        const key = [annotation.url, annotation.start_index, annotation.end_index].join('|');
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);

        citations.push({
          url: annotation.url,
          ...(typeof annotation.title === 'string' ? { title: annotation.title } : {}),
          ...(Number.isInteger(annotation.start_index) ? { start_index: annotation.start_index } : {}),
          ...(Number.isInteger(annotation.end_index) ? { end_index: annotation.end_index } : {})
        });
      }
    }
  }

  return citations;
}

function extractOpenAiWebSearchSources(upstreamJson) {
  if (!upstreamJson || typeof upstreamJson !== 'object' || !Array.isArray(upstreamJson.output)) {
    return [];
  }

  const sources = [];
  for (const item of upstreamJson.output) {
    if (
      !item ||
      typeof item !== 'object' ||
      item.type !== 'web_search_call' ||
      !item.action ||
      !Array.isArray(item.action.sources)
    ) {
      continue;
    }

    sources.push(...item.action.sources);
  }

  return sources;
}

function extractOpenAiReasoningSummary(upstreamJson) {
  if (!upstreamJson || typeof upstreamJson !== 'object' || !Array.isArray(upstreamJson.output)) {
    return '';
  }

  const summaries = [];
  for (const item of upstreamJson.output) {
    if (!item || item.type !== 'reasoning' || !Array.isArray(item.summary)) {
      continue;
    }

    for (const summary of item.summary) {
      if (summary && typeof summary.text === 'string' && summary.text) {
        summaries.push(summary.text);
      }
    }
  }

  return summaries.join('\n\n');
}

function extractAnthropicResponseText(upstreamJson) {
  if (!upstreamJson || typeof upstreamJson !== 'object' || !Array.isArray(upstreamJson.content)) {
    return '';
  }

  let text = '';

  for (const item of upstreamJson.content) {
    if (item && typeof item.text === 'string') {
      text += item.text;
    }
  }

  return text;
}

function extractGeminiResponseText(upstreamJson) {
  if (!upstreamJson || typeof upstreamJson !== 'object' || !Array.isArray(upstreamJson.candidates)) {
    return '';
  }

  let text = '';

  for (const candidate of upstreamJson.candidates) {
    if (!candidate || typeof candidate !== 'object' || !candidate.content || !Array.isArray(candidate.content.parts)) {
      continue;
    }

    for (const part of candidate.content.parts) {
      if (part && typeof part.text === 'string') {
        text += part.text;
      }
    }
  }

  return text;
}

function extractUpstreamErrorMessage(upstreamJson, fallbackMessage) {
  if (upstreamJson && typeof upstreamJson.error?.message === 'string' && upstreamJson.error.message) {
    return upstreamJson.error.message;
  }

  return fallbackMessage;
}

function resolveImageMimeType(outputFormat) {
  if (outputFormat === 'jpeg') {
    return 'image/jpeg';
  }

  if (outputFormat === 'webp') {
    return 'image/webp';
  }

  return 'image/png';
}

function extractOpenAiResponseImages(upstreamJson, requestPayload) {
  if (!upstreamJson || typeof upstreamJson !== 'object' || !Array.isArray(upstreamJson.output)) {
    return [];
  }

  const fallbackOutputFormat = requestPayload?.imageGeneration?.output_format || 'png';
  const images = [];

  for (const item of upstreamJson.output) {
    if (
      !item ||
      typeof item !== 'object' ||
      item.type !== 'image_generation_call' ||
      typeof item.result !== 'string' ||
      !item.result
    ) {
      continue;
    }

    const outputFormat = normalizeOptionalString(item.output_format) || fallbackOutputFormat;
    images.push({
      id: typeof item.id === 'string' ? item.id : null,
      image_base64: item.result,
      mime_type: resolveImageMimeType(outputFormat),
      output_format: outputFormat,
      revised_prompt: typeof item.revised_prompt === 'string' ? item.revised_prompt : null,
      size: typeof item.size === 'string' ? item.size : null,
      quality: typeof item.quality === 'string' ? item.quality : null,
      background: typeof item.background === 'string' ? item.background : null,
      action: typeof item.action === 'string' ? item.action : null,
      status: typeof item.status === 'string' ? item.status : null
    });
  }

  return images;
}

function buildChatResponsePayload(requestPayload, upstreamJson) {
  switch (requestPayload.provider) {
    case 'openai': {
      const responseText = extractResponseText(upstreamJson);
      const images = extractOpenAiResponseImages(upstreamJson, requestPayload);
      const responsePayload = {
        response: responseText,
        images,
        request_id: requestPayload.requestId,
        provider: requestPayload.provider,
        model: upstreamJson.model || requestPayload.model,
        response_id: upstreamJson.id || null,
        previous_response_id: upstreamJson.previous_response_id || requestPayload.previousResponseId || null,
        conversation_id: requestPayload.conversationId || null
      };

      if (requestPayload.tools?.webSearch) {
        responsePayload.citations = extractOpenAiResponseCitations(upstreamJson);
        if (requestPayload.tools.webSearch.include_sources) {
          responsePayload.sources = extractOpenAiWebSearchSources(upstreamJson);
        }
      }

      const reasoningSummary = extractOpenAiReasoningSummary(upstreamJson);
      if (reasoningSummary) {
        responsePayload.reasoning_summary = reasoningSummary;
      }

      return responsePayload;
    }
    case 'anthropic':
      return {
        response: extractAnthropicResponseText(upstreamJson),
        images: [],
        request_id: requestPayload.requestId,
        provider: requestPayload.provider,
        model: upstreamJson.model || requestPayload.model,
        response_id: upstreamJson.id || null,
        previous_response_id: null,
        conversation_id: requestPayload.conversationId || null
      };
    case 'gemini':
      return {
        response: extractGeminiResponseText(upstreamJson),
        images: [],
        request_id: requestPayload.requestId,
        provider: requestPayload.provider,
        model: requestPayload.model,
        response_id: null,
        previous_response_id: null,
        conversation_id: requestPayload.conversationId || null
      };
    default:
      return {
        response: '',
        images: [],
        request_id: requestPayload.requestId,
        provider: requestPayload.provider,
        model: requestPayload.model,
        response_id: null,
        previous_response_id: null,
        conversation_id: requestPayload.conversationId || null
      };
  }
}

function validateChatPayload(payload) {
  try {
    const provider = normalizeProviderName(payload.provider) || DEFAULT_PROVIDER;
    if (!SUPPORTED_PROVIDERS.has(provider)) {
      return { error: `provider is not supported: ${provider}` };
    }

    const providerConfig = PROVIDER_CONFIG[provider];
    const model =
      typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : providerConfig.defaultModel;
    const stream = payload.stream === undefined ? false : payload.stream;
    if (typeof stream !== 'boolean') {
      return { error: 'stream must be a boolean' };
    }

    const conversationId = normalizeOptionalString(payload.conversation_id);
    const previousResponseId = normalizeOptionalString(payload.previous_response_id);
    const normalizedInput = normalizeOpenAiInput(payload);
    const imageGeneration = normalizeImageGenerationConfig(payload.image_generation);
    const modelDefinition = providerConfig.models[model];

    if (normalizedInput.textLength > MAX_INPUT_CHARS) {
      return { error: `text input exceeds ${MAX_INPUT_CHARS} characters` };
    }

    if (!modelDefinition || !providerConfig.allowedModels.has(model)) {
      return { error: 'model is not allowed' };
    }

    const reasoning = normalizeReasoningConfig(payload.reasoning, provider, modelDefinition);
    const tools = normalizeToolsConfig(payload.tools, provider, modelDefinition);

    if (stream && !modelDefinition.capabilities.streaming) {
      return { error: `stream is not supported for provider: ${provider}` };
    }

    if (imageGeneration && provider !== 'openai') {
      return { error: `image_generation is not supported for provider: ${provider}` };
    }

    if (normalizedInput.hasImageInput && !modelDefinition.capabilities.image_input) {
      return { error: `image input is not supported for provider: ${provider}` };
    }

    if (!normalizedInput.message && provider !== 'openai') {
      return {
        error: `structured input for provider ${provider} must flatten to plain text`
      };
    }

    return {
      value: {
        provider,
        model,
        modelDefinition,
        stream,
        conversationId,
        previousResponseId,
        message: normalizedInput.message,
        input: normalizedInput.input,
        imageGeneration,
        reasoning,
        tools
      }
    };
  } catch (error) {
    return { error: error.message || 'Invalid request payload' };
  }
}

function buildProviderEndpoint(providerConfig, modelDefinition) {
  const endpoint = modelDefinition?.api_endpoint || providerConfig.transport.endpoint;
  return `${providerConfig.baseUrl.replace(/\/$/, '')}/${endpoint.replace(/^\//, '')}`;
}

async function callOpenAiChat({
  input,
  model,
  modelDefinition,
  stream,
  conversationId,
  previousResponseId,
  imageGeneration,
  reasoning,
  tools,
  requestId
}) {
  if (!PROVIDER_CONFIG.openai.apiKey) {
    const error = new Error('OPENAI_API_KEY is not configured');
    error.statusCode = 500;
    throw error;
  }

  const safetyIdentifier = buildUserIdentifier(conversationId);
  const payload = {
    model,
    input,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    stream
  };

  if (safetyIdentifier) {
    payload.safety_identifier = safetyIdentifier;
  }

  if (previousResponseId) {
    payload.previous_response_id = previousResponseId;
  }

  const upstreamTools = buildOpenAiTools({ imageGeneration, tools });
  if (upstreamTools.length > 0) {
    payload.tools = upstreamTools;
  }

  if (reasoning) {
    payload.reasoning = reasoning;
  }

  if (imageGeneration) {
    if (imageGeneration.force) {
      payload.tool_choice = {
        type: 'image_generation'
      };
    }
  }

  if (tools?.webSearch?.include_sources) {
    payload.include = ['web_search_call.action.sources'];
  }

  const upstreamResponse = await fetch(buildProviderEndpoint(PROVIDER_CONFIG.openai, modelDefinition), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${PROVIDER_CONFIG.openai.apiKey}`,
      'content-type': 'application/json',
      'x-request-id': requestId
    },
    body: JSON.stringify(payload)
  });

  return upstreamResponse;
}

async function callAnthropicChat({ message, model, modelDefinition, requestId }) {
  if (!PROVIDER_CONFIG.anthropic.apiKey) {
    const error = new Error('ANTHROPIC_API_KEY is not configured');
    error.statusCode = 500;
    throw error;
  }

  return fetch(buildProviderEndpoint(PROVIDER_CONFIG.anthropic, modelDefinition), {
    method: 'POST',
    headers: {
      'x-api-key': PROVIDER_CONFIG.anthropic.apiKey,
      'anthropic-version': PROVIDER_CONFIG.anthropic.apiVersion,
      'content-type': 'application/json',
      'x-request-id': requestId
    },
    body: JSON.stringify({
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      messages: [
        {
          role: 'user',
          content: message
        }
      ]
    })
  });
}

async function callGeminiChat({ message, model, modelDefinition, requestId }) {
  if (!PROVIDER_CONFIG.gemini.apiKey) {
    const error = new Error('GEMINI_API_KEY is not configured');
    error.statusCode = 500;
    throw error;
  }

  const endpoint = `${PROVIDER_CONFIG.gemini.baseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(model)}:${
    modelDefinition?.api_endpoint || PROVIDER_CONFIG.gemini.transport.endpoint
  }`;

  return fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': PROVIDER_CONFIG.gemini.apiKey,
      'x-request-id': requestId
    },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: message
            }
          ]
        }
      ],
      generationConfig: {
        maxOutputTokens: MAX_OUTPUT_TOKENS
      }
    })
  });
}

async function callProviderChat(requestPayload, requestId) {
  switch (requestPayload.provider) {
    case 'openai':
      return callOpenAiChat({ ...requestPayload, requestId });
    case 'anthropic':
      return callAnthropicChat({ ...requestPayload, requestId });
    case 'gemini':
      return callGeminiChat({ ...requestPayload, requestId });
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
    const message = extractUpstreamErrorMessage(
      upstreamJson,
      `${requestPayload.provider} request failed`
    );
    sendJson(request, response, upstreamResponse.status, {
      error: message,
      request_id: requestId
    });
    return;
  }

  sendJson(
    request,
    response,
    200,
    buildChatResponsePayload({ ...requestPayload, requestId }, upstreamJson)
  );
}

async function handleStreamingChat(request, response, requestPayload, requestId) {
  const upstreamResponse = await callProviderChat({ ...requestPayload, stream: true }, requestId);

  if (!upstreamResponse.ok || !upstreamResponse.body) {
    const upstreamJson = await upstreamResponse.json().catch(() => null);
    const message = extractUpstreamErrorMessage(
      upstreamJson,
      `${requestPayload.provider} streaming request failed`
    );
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

  if (request.method === 'GET' && url.pathname === '/providers') {
    sendJson(request, response, 200, buildProviderDiscoveryPayload());
    return;
  }

  const providerModelsMatch = url.pathname.match(/^\/providers\/([^/]+)\/models$/);
  if (request.method === 'GET' && providerModelsMatch) {
    handleProviderModels(request, response, providerModelsMatch[1]);
    return;
  }

  if (
    request.method === 'OPTIONS' &&
    (url.pathname === '/chat' ||
      url.pathname === '/providers' ||
      Boolean(providerModelsMatch))
  ) {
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

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`FAW Server listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  });
}

module.exports = {
  buildChatResponsePayload,
  buildOpenAiImageGenerationTool,
  buildOpenAiTools,
  buildOpenAiWebSearchTool,
  buildProviderDiscoveryPayload,
  buildProviderModelsDiscoveryPayload,
  extractOpenAiReasoningSummary,
  extractOpenAiResponseCitations,
  extractOpenAiWebSearchSources,
  extractOpenAiResponseImages,
  MODEL_REGISTRY,
  normalizeImageGenerationConfig,
  normalizeOpenAiInput,
  normalizeReasoningConfig,
  normalizeToolsConfig,
  validateChatPayload
};
