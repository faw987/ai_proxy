const form = document.getElementById('chat-form');
const providerInput = document.getElementById('provider');
const modelInput = document.getElementById('model');
const previousResponseIdInput = document.getElementById('previous_response_id');
const messageInput = document.getElementById('message');
const conversationIdInput = document.getElementById('conversation_id');
const streamInput = document.getElementById('stream');
const responseOutput = document.getElementById('response');
const statusOutput = document.getElementById('status');
const requestIdOutput = document.getElementById('request-id');
const submitButton = document.getElementById('submit');

function setBusy(isBusy) {
  submitButton.disabled = isBusy;
  statusOutput.textContent = isBusy ? 'Working...' : 'Idle';
}

function setLatestResponseId(responseId) {
  if (typeof responseId === 'string' && responseId.trim()) {
    previousResponseIdInput.value = responseId.trim();
  }
}

function applyResponseMetadata(data) {
  if (data && typeof data.response_id === 'string') {
    setLatestResponseId(data.response_id);
  }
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

  responseOutput.textContent = '';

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
          const event = JSON.parse(dataLine);
          if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
            responseOutput.textContent += event.delta;
          }

          if (event.type === 'response.created' && typeof event.response?.id === 'string') {
            setLatestResponseId(event.response.id);
          }

          if (event.type === 'response.completed' && typeof event.response?.id === 'string') {
            setLatestResponseId(event.response.id);
          }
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
  responseOutput.textContent = '';
  requestIdOutput.textContent = '';

  const payload = {
    provider: providerInput.value,
    model: modelInput.value,
    previous_response_id: previousResponseIdInput.value,
    message: messageInput.value,
    conversation_id: conversationIdInput.value,
    stream: streamInput.checked
  };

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
    submitButton.disabled = false;
  }
});
