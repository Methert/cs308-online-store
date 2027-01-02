import { API_URL, ApiError } from './api.js';
import { readToken } from './storage.js';

// Everything the support agent page (Req. 13) reads from the API or sends to it.
// The endpoints are in backend/src/routes/support.routes.js, only support agents can use them:
//   queue   GET   /api/support/agent/queue   { waiting: [oldest first], active: [the chats I claimed] }
//   live    GET   /api/support/agent/stream  (Server-Sent Events, one event for every change of the queue)
//   claim   PATCH /api/support/agent/conversations/:id/claim  (409 when another agent was faster)
// A chat is a support_conversations row with its customer and its messages.

// the queue sends only the newest message of a chat, a claimed chat comes with all of them (oldest first)
function newestMessage(messages = []) {
  let newest = null;
  for (const message of messages) {
    if (!newest || message.createdAt > newest.createdAt) newest = message;
  }
  return newest;
}

export function fromServerChat(chat) {
  const message = newestMessage(chat.messages);
  return {
    id: chat.id,
    status: chat.status,
    // a signed-in customer has an account, a guest only has the name they typed in the chat (if any)
    from: chat.customer?.name ?? (chat.guestName || 'Guest'),
    customerId: chat.customerId ?? null,
    startedAt: chat.createdAt,
    claimedAt: chat.claimedAt ?? null,
    // a message can be only a file, then it has no text
    lastMessage: message ? { text: message.body ?? '', fromAgent: message.senderType === 'agent', sentAt: message.createdAt } : null,
  };
}

export async function loadAgentQueue(authorizedRequest, signal) {
  const data = await authorizedRequest('/support/agent/queue', { signal });
  return { waiting: data.waiting.map(fromServerChat), active: data.active.map(fromServerChat) };
}

// the answer is the claimed chat, an error says why it could not be claimed
export async function claimChat(authorizedRequest, id) {
  const data = await authorizedRequest(`/support/agent/conversations/${id}/claim`, { method: 'PATCH' });
  return fromServerChat(data.conversation);
}

export async function loadConversation(authorizedRequest, id, signal) {
  const data = await authorizedRequest(`/support/conversations/${id}`, { signal });
  return data.conversation;
}

export async function loadCustomerContext(authorizedRequest, id, signal) {
  const data = await authorizedRequest(`/support/agent/conversations/${id}/context`, { signal });
  return data.customerContext;
}

export async function sendAgentMessage(authorizedRequest, id, body) {
  const data = await authorizedRequest(`/support/conversations/${id}/messages`, {
    method: 'POST',
    body: { body },
  });
  return data.message;
}

export async function sendAgentAttachment(authorizedRequest, id, file, body = '') {
  const formData = new FormData();
  formData.append('file', file);
  if (body) formData.append('message', body);
  const data = await authorizedRequest(`/support/conversations/${id}/attachments`, {
    method: 'POST',
    body: formData,
  });
  return data.message;
}

export async function closeConversation(authorizedRequest, id) {
  const data = await authorizedRequest(`/support/conversations/${id}/close`, {
    method: 'PATCH',
  });
  return data.conversation;
}

// "Dec 18, 2026, 10:42 AM", for a chat the time matters and not only the day
export function formatTime(isoDate) {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(isoDate));
}

// One event of the stream is a few lines with an empty line after them:
//   event: queue_claimed
//   data: {"conversationId":12,"agentId":5}
export function parseStreamEvent(block) {
  const event = { name: 'message', data: null };
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event.name = line.slice(6).trim();
    if (line.startsWith('data:')) {
      try {
        event.data = JSON.parse(line.slice(5));
      } catch {
        event.data = null;
      }
    }
  }
  return event;
}

// The API writes to the stream only when the queue changes, it sends nothing in between. A stream can
// also die without being closed (the Vite dev proxy keeps it open when the API is stopped), so after
// this long without any event the stream is closed and the page opens a new one.
const QUIET_TIME = 30000;

// The stream needs the Authorization header like the other agent requests, but EventSource cannot send
// headers, so it is read with fetch (the invoice PDF in sales-api.js is loaded the same way).
// onEvent gets every event. The promise ends with 'closed' when the server closes the stream,
// or with 'quiet' when nothing came for quietTime milliseconds.
export async function watchAgentQueue(onEvent, signal, quietTime = QUIET_TIME) {
  let response;
  try {
    response = await fetch(`${API_URL}/api/support/agent/stream`, {
      headers: { Accept: 'text/event-stream', Authorization: `Bearer ${readToken()}` },
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError('The shop could not be reached. Check your connection and try again.');
  }
  if (!response.ok) {
    // errors come as JSON like every other API answer
    const payload = await response.json().catch(() => null);
    throw new ApiError(payload?.error || 'Live updates could not be started.', response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (!signal?.aborted) {
    let timer;
    const quiet = new Promise(resolve => { timer = setTimeout(() => resolve('quiet'), quietTime); });
    let piece;
    try {
      piece = await Promise.race([reader.read(), quiet]);
    } finally {
      clearTimeout(timer);
    }
    if (piece === 'quiet') {
      // close this connection, the caller opens a new one
      reader.cancel().catch(() => {});
      return 'quiet';
    }
    if (piece.done) return 'closed';
    text += decoder.decode(piece.value, { stream: true });
    // the last part can be half of an event, it waits for the next piece
    const blocks = text.split('\n\n');
    text = blocks.pop();
    for (const block of blocks) {
      if (block.trim()) onEvent(parseStreamEvent(block));
    }
  }
  return 'closed';
}
