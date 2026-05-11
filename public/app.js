const form = document.getElementById('chat-form');
const providerInput = document.getElementById('provider');
const modelInput = document.getElementById('model');
const previousResponseIdInput = document.getElementById('previous_response_id');
const messageInput = document.getElementById('message');
const conversationIdInput = document.getElementById('conversation_id');
const streamInput = document.getElementById('stream');
const inputImagesInput = document.getElementById('input_images');
const clearImagesButton = document.getElementById('clear_images');
const imageDetailInput = document.getElementById('image_detail');
const generateImagesInput = document.getElementById('generate_images');
const imageActionInput = document.getElementById('image_action');
const imageSizeInput = document.getElementById('image_size');
const imageQualityInput = document.getElementById('image_quality');
const imageFormatInput = document.getElementById('image_format');
const imageBackgroundInput = document.getElementById('image_background');
const imageModelInput = document.getElementById('image_model');
const partialImagesInput = document.getElementById('partial_images');
const imageOutputCompressionInput = document.getElementById('image_output_compression');
const forceImageGenerationInput = document.getElementById('force_image_generation');
const selectedImagesOutput = document.getElementById('selected_images');
const responseImagesOutput = document.getElementById('response-images');
const responseOutput = document.getElementById('response');
const statusOutput = document.getElementById('status');
const requestIdOutput = document.getElementById('request-id');
const submitButton = document.getElementById('submit');

let isBusy = false;
let isPreparingImages = false;
let selectedImages = [];
const renderedResponseImages = new Map();

function normalizeProvider(provider) {
  return provider.trim().toLowerCase();
}

function providerSupportsStreaming(provider) {
  return normalizeProvider(provider) === 'openai';
}

function providerSupportsPreviousResponseId(provider) {
  return normalizeProvider(provider) === 'openai';
}

function providerSupportsImages(provider) {
  return normalizeProvider(provider) === 'openai';
}

function setBusy(nextBusy) {
  isBusy = nextBusy;
  syncUiState();
}

function setPreparingImages(nextPreparing) {
  isPreparingImages = nextPreparing;
  syncUiState();
}

function syncUiState() {
  const provider = providerInput.value || '';
  const supportsStreaming = providerSupportsStreaming(provider);
  const supportsPreviousResponseId = providerSupportsPreviousResponseId(provider);
  const supportsImages = providerSupportsImages(provider);

  if (!supportsStreaming) {
    streamInput.checked = false;
  }

  if (!supportsPreviousResponseId) {
    previousResponseIdInput.value = '';
  }

  if (!supportsImages) {
    generateImagesInput.checked = false;
  }

  const imageGenerationEnabled = supportsImages && generateImagesInput.checked;
  const controlDisabled = isBusy || isPreparingImages;

  submitButton.disabled = controlDisabled;
  streamInput.disabled = controlDisabled || !supportsStreaming;
  previousResponseIdInput.disabled = controlDisabled || !supportsPreviousResponseId;
  inputImagesInput.disabled = controlDisabled || !supportsImages;
  imageDetailInput.disabled = controlDisabled || !supportsImages;
  clearImagesButton.disabled = controlDisabled || selectedImages.length === 0;
  generateImagesInput.disabled = controlDisabled || !supportsImages;

  [
    imageActionInput,
    imageSizeInput,
    imageQualityInput,
    imageFormatInput,
    imageBackgroundInput,
    imageModelInput,
    imageOutputCompressionInput,
    forceImageGenerationInput
  ].forEach((input) => {
    input.disabled = controlDisabled || !imageGenerationEnabled;
  });

  partialImagesInput.disabled = controlDisabled || !imageGenerationEnabled || !streamInput.checked;
}

function setLatestResponseId(responseId) {
  if (typeof responseId === 'string' && responseId.trim()) {
    previousResponseIdInput.value = responseId.trim();
  }
}

function outputFormatToMimeType(outputFormat) {
  if (outputFormat === 'jpeg') {
    return 'image/jpeg';
  }

  if (outputFormat === 'webp') {
    return 'image/webp';
  }

  return 'image/png';
}

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function renderEmptyImageState(container, message) {
  clearNode(container);
  const placeholder = document.createElement('div');
  placeholder.className = 'image-empty';
  placeholder.textContent = message;
  container.appendChild(placeholder);
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '';
  }

  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderSelectedImages() {
  if (!selectedImages.length) {
    renderEmptyImageState(selectedImagesOutput, 'No input images selected.');
    return;
  }

  clearNode(selectedImagesOutput);

  for (const image of selectedImages) {
    const figure = document.createElement('figure');
    figure.className = 'image-card';

    const preview = document.createElement('img');
    preview.src = image.dataUrl;
    preview.alt = image.name;

    const caption = document.createElement('figcaption');

    const name = document.createElement('span');
    name.className = 'image-name';
    name.textContent = image.name;

    const meta = document.createElement('span');
    meta.className = 'image-meta';
    meta.textContent = formatFileSize(image.size);

    caption.append(name, meta);
    figure.append(preview, caption);
    selectedImagesOutput.appendChild(figure);
  }
}

function clearResponseImages() {
  renderedResponseImages.clear();
  renderEmptyImageState(responseImagesOutput, 'No generated images yet.');
}

function ensureResponseImageCard(key) {
  const existing = renderedResponseImages.get(key);
  if (existing) {
    return existing;
  }

  if (responseImagesOutput.firstElementChild?.classList.contains('image-empty')) {
    clearNode(responseImagesOutput);
  }

  const figure = document.createElement('figure');
  figure.className = 'image-card';

  const preview = document.createElement('img');
  preview.alt = 'Model output image';

  const caption = document.createElement('figcaption');

  const name = document.createElement('span');
  name.className = 'image-name';

  const meta = document.createElement('span');
  meta.className = 'image-meta';

  const prompt = document.createElement('p');
  prompt.className = 'image-prompt';
  prompt.hidden = true;

  caption.append(name, meta, prompt);
  figure.append(preview, caption);
  responseImagesOutput.appendChild(figure);

  const record = { figure, preview, name, meta, prompt };
  renderedResponseImages.set(key, record);
  return record;
}

function normalizeResponseImage(image) {
  if (!image || typeof image !== 'object' || typeof image.image_base64 !== 'string' || !image.image_base64) {
    return null;
  }

  const outputFormat =
    typeof image.output_format === 'string' && image.output_format ? image.output_format : imageFormatInput.value || 'png';

  return {
    id: typeof image.id === 'string' ? image.id : null,
    image_base64: image.image_base64,
    mime_type:
      typeof image.mime_type === 'string' && image.mime_type ? image.mime_type : outputFormatToMimeType(outputFormat),
    output_format: outputFormat,
    revised_prompt: typeof image.revised_prompt === 'string' ? image.revised_prompt : '',
    size: typeof image.size === 'string' ? image.size : '',
    quality: typeof image.quality === 'string' ? image.quality : '',
    background: typeof image.background === 'string' ? image.background : '',
    action: typeof image.action === 'string' ? image.action : '',
    status: typeof image.status === 'string' ? image.status : ''
  };
}

function upsertResponseImage(image, fallbackLabel) {
  const normalizedImage = normalizeResponseImage(image);
  if (!normalizedImage) {
    return;
  }

  const key = normalizedImage.id || fallbackLabel || `image-${renderedResponseImages.size + 1}`;
  const card = ensureResponseImageCard(key);
  card.preview.src = `data:${normalizedImage.mime_type};base64,${normalizedImage.image_base64}`;
  card.preview.alt = normalizedImage.revised_prompt || 'Generated image';
  card.name.textContent = normalizedImage.id || fallbackLabel || 'Generated image';

  const metaParts = [];
  if (normalizedImage.status) {
    metaParts.push(normalizedImage.status);
  }
  if (normalizedImage.output_format) {
    metaParts.push(normalizedImage.output_format.toUpperCase());
  }
  if (normalizedImage.size) {
    metaParts.push(normalizedImage.size);
  }
  if (normalizedImage.quality) {
    metaParts.push(normalizedImage.quality);
  }
  card.meta.textContent = metaParts.join(' · ');

  if (normalizedImage.revised_prompt) {
    card.prompt.hidden = false;
    card.prompt.textContent = normalizedImage.revised_prompt;
  } else {
    card.prompt.hidden = true;
    card.prompt.textContent = '';
  }
}

function renderResponseImages(images) {
  if (!Array.isArray(images) || !images.length) {
    clearResponseImages();
    return;
  }

  clearNode(responseImagesOutput);
  renderedResponseImages.clear();

  images.forEach((image, index) => {
    upsertResponseImage(image, `image-${index + 1}`);
  });
}

function applyResponseMetadata(data) {
  if (data && typeof data.response_id === 'string') {
    setLatestResponseId(data.response_id);
  }

  renderResponseImages(data?.images);
}

function normalizeStreamingImageItem(item) {
  if (!item || typeof item !== 'object' || item.type !== 'image_generation_call' || typeof item.result !== 'string') {
    return null;
  }

  return normalizeResponseImage({
    id: item.id,
    image_base64: item.result,
    mime_type: item.mime_type,
    output_format: item.output_format,
    revised_prompt: item.revised_prompt,
    size: item.size,
    quality: item.quality,
    background: item.background,
    action: item.action,
    status: item.status || 'completed'
  });
}

async function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function loadSelectedImages(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) {
    selectedImages = [];
    renderSelectedImages();
    syncUiState();
    return;
  }

  setPreparingImages(true);
  statusOutput.textContent = 'Preparing images...';

  try {
    selectedImages = await Promise.all(
      files.map(async (file) => ({
        name: file.name,
        size: file.size,
        dataUrl: await readFileAsDataUrl(file)
      }))
    );
    renderSelectedImages();
    statusOutput.textContent = 'Idle';
  } catch (error) {
    selectedImages = [];
    renderSelectedImages();
    statusOutput.textContent = 'Error';
    responseOutput.textContent = error.message;
  } finally {
    setPreparingImages(false);
  }
}

function clearSelectedImages() {
  selectedImages = [];
  inputImagesInput.value = '';
  renderSelectedImages();
  syncUiState();
}

function buildRequestPayload() {
  const provider = providerInput.value || '';
  const payload = {
    provider,
    model: modelInput.value,
    previous_response_id: previousResponseIdInput.value,
    conversation_id: conversationIdInput.value,
    stream: streamInput.checked
  };

  const promptText = messageInput.value.trim();
  const supportsImages = providerSupportsImages(provider);

  if (supportsImages && selectedImages.length) {
    const content = [];

    if (promptText) {
      content.push({
        type: 'text',
        text: promptText
      });
    }

    selectedImages.forEach((image) => {
      content.push({
        type: 'image',
        image_url: image.dataUrl,
        detail: imageDetailInput.value
      });
    });

    payload.input = [
      {
        role: 'user',
        content
      }
    ];
  } else {
    payload.message = messageInput.value;
  }

  if (supportsImages && generateImagesInput.checked) {
    payload.image_generation = {
      enabled: true,
      action: imageActionInput.value,
      size: imageSizeInput.value,
      quality: imageQualityInput.value,
      output_format: imageFormatInput.value,
      background: imageBackgroundInput.value,
      force: forceImageGenerationInput.checked
    };

    const imageModel = imageModelInput.value.trim();
    if (imageModel) {
      payload.image_generation.model = imageModel;
    }

    const partialImages = Number(partialImagesInput.value || '0');
    if (Number.isInteger(partialImages) && partialImages > 0) {
      payload.image_generation.partial_images = partialImages;
    }

    const outputCompression = imageOutputCompressionInput.value.trim();
    if (outputCompression) {
      payload.image_generation.output_compression = Number(outputCompression);
    }
  }

  return payload;
}

async function handleStandardResponse(payload) {
  const response = await fetch('/chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json();
  requestIdOutput.textContent = data.request_id ? `Request ID: ${data.request_id}` : '';

  if (!response.ok) {
    throw new Error(data.error || 'Request failed');
  }

  applyResponseMetadata(data);
  responseOutput.textContent = data.response || '';
}

function handleStreamingEvent(event) {
  if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
    responseOutput.textContent += event.delta;
    return;
  }

  if (
    (event.type === 'response.created' || event.type === 'response.completed') &&
    typeof event.response?.id === 'string'
  ) {
    setLatestResponseId(event.response.id);
  }

  if (event.type === 'response.completed' && Array.isArray(event.response?.output)) {
    event.response.output.forEach((item, index) => {
      const imageItem = normalizeStreamingImageItem(item);
      if (imageItem) {
        upsertResponseImage(imageItem, `image-${index + 1}`);
      }
    });
  }

  if (
    event.type === 'response.image_generation_call.partial_image' &&
    typeof event.partial_image_b64 === 'string' &&
    event.partial_image_b64
  ) {
    upsertResponseImage(
      {
        id: typeof event.item_id === 'string' ? event.item_id : null,
        image_base64: event.partial_image_b64,
        output_format: imageFormatInput.value || 'png',
        status: `partial ${Number(event.partial_image_index || 0) + 1}`
      },
      'partial-image'
    );
    return;
  }

  if (event.type === 'response.output_item.done') {
    const imageItem = normalizeStreamingImageItem(event.item);
    if (imageItem) {
      upsertResponseImage(imageItem, `image-${event.output_index + 1}`);
    }
  }
}

async function handleStreamingResponse(payload) {
  const response = await fetch('/chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const requestId = response.headers.get('x-request-id');
  requestIdOutput.textContent = requestId ? `Request ID: ${requestId}` : '';

  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Streaming request failed');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() || '';

    for (const rawEvent of events) {
      const dataLines = rawEvent
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());

      for (const dataLine of dataLines) {
        if (dataLine === '[DONE]') {
          return;
        }

        try {
          handleStreamingEvent(JSON.parse(dataLine));
        } catch {
          // Ignore malformed events and keep consuming the stream.
        }
      }
    }
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  setBusy(true);
  statusOutput.textContent = 'Working...';
  responseOutput.textContent = '';
  requestIdOutput.textContent = '';
  clearResponseImages();

  const payload = buildRequestPayload();

  try {
    if (payload.stream) {
      await handleStreamingResponse(payload);
    } else {
      await handleStandardResponse(payload);
    }
    statusOutput.textContent = 'Complete';
  } catch (error) {
    statusOutput.textContent = 'Error';
    responseOutput.textContent = error.message;
  } finally {
    setBusy(false);
  }
});

providerInput.addEventListener('input', syncUiState);
generateImagesInput.addEventListener('change', syncUiState);
inputImagesInput.addEventListener('change', async () => {
  await loadSelectedImages(inputImagesInput.files);
});
clearImagesButton.addEventListener('click', clearSelectedImages);

renderSelectedImages();
clearResponseImages();
syncUiState();
