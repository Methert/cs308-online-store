import { expect, test, vi } from 'vitest';
import { api, failure } from '../test/api-fixture.js';
import { AUTH_KEY } from './storage.js';
import {
  closeConversation,
  fromServerChat,
  loadConversation,
  loadCustomerContext,
  parseStreamEvent,
  sendAgentMessage,
  watchAgentQueue,
} from './support-api.js';

test('a chat gets the name of the customer or the guest and its newest message', () => {
  // a waiting chat from the queue: only the newest message is sent
  expect(fromServerChat({
    id: 21, status: 'waiting', customerId: null, guestName: 'Misty', agentId: null, claimedAt: null,
    createdAt: '2026-12-18T09:00:00.000Z', customer: null,
    messages: [{ id: 301, senderType: 'customer', body: 'Do you ship to Izmir?', createdAt: '2026-12-18T09:00:00.000Z' }],
  })).toEqual({
    id: 21, status: 'waiting', from: 'Misty', customerId: null, startedAt: '2026-12-18T09:00:00.000Z', claimedAt: null,
    lastMessage: { text: 'Do you ship to Izmir?', fromAgent: false, sentAt: '2026-12-18T09:00:00.000Z' },
  });

  // a claimed chat comes with all of its messages, oldest first, and the first one is only a photo
  const claimed = fromServerChat({
    id: 22, status: 'active', customerId: 99, guestName: null, agentId: 9, claimedAt: '2026-12-18T09:10:00.000Z',
    createdAt: '2026-12-18T09:05:00.000Z', customer: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test' },
    messages: [
      { id: 302, senderType: 'customer', body: null, createdAt: '2026-12-18T09:05:00.000Z' },
      { id: 303, senderType: 'agent', body: 'Hello! How can I help?', createdAt: '2026-12-18T09:11:00.000Z' },
    ],
  });
  expect(claimed.from).toBe('Demo Customer');
  expect(claimed.customerId).toBe(99);
  expect(claimed.lastMessage).toEqual({ text: 'Hello! How can I help?', fromAgent: true, sentAt: '2026-12-18T09:11:00.000Z' });

  // a guest who did not type a name, in a chat without messages
  const nameless = fromServerChat({ id: 23, status: 'waiting', customerId: null, guestName: null, createdAt: '2026-12-18T09:20:00.000Z', customer: null, messages: [] });
  expect(nameless.from).toBe('Guest');
  expect(nameless.lastMessage).toBeNull();
});

test('one event of the stream has a name and JSON data', () => {
  expect(parseStreamEvent('event: queue_claimed\ndata: {"conversationId":12,"agentId":5}')).toEqual({ name: 'queue_claimed', data: { conversationId: 12, agentId: 5 } });
  expect(parseStreamEvent('event: connected\ndata: {}')).toEqual({ name: 'connected', data: {} });
  expect(parseStreamEvent('data: not json')).toEqual({ name: 'message', data: null });
});

test('the agent stream is read with the sign-in token, also when an event comes in two pieces', async () => {
  sessionStorage.setItem(AUTH_KEY, 'token:9');
  const encoder = new TextEncoder();
  // the second event is cut in the middle of its name
  const pieces = ['event: connected\ndata: {}\n\nevent: queue_', 'added\ndata: {"conversationId":7}\n\n'];
  const reader = { read: async () => (pieces.length ? { done: false, value: encoder.encode(pieces.shift()) } : { done: true }) };
  api.overrides.set('GET /api/support/agent/stream', { ok: true, status: 200, body: { getReader: () => reader } });
  const events = [];
  expect(await watchAgentQueue(event => events.push(event))).toBe('closed');
  expect(events).toEqual([{ name: 'connected', data: {} }, { name: 'queue_added', data: { conversationId: 7 } }]);
  expect(api.calls[0].options.headers.Authorization).toBe('Bearer token:9');
});

test('a stream where nothing comes for a long time is closed, so a new one can be opened', async () => {
  // the API was stopped behind the dev proxy: the stream stays open but nothing comes any more
  let cancelled = false;
  const reader = { read: () => new Promise(() => {}), cancel: async () => { cancelled = true; } };
  api.overrides.set('GET /api/support/agent/stream', { ok: true, status: 200, body: { getReader: () => reader } });
  expect(await watchAgentQueue(() => {}, undefined, 20)).toBe('quiet');
  expect(cancelled).toBe(true);
});

test('a stream the API refuses gives the message of the API', async () => {
  api.overrides.set('GET /api/support/agent/stream', failure('Insufficient permissions', 403));
  await expect(watchAgentQueue(() => {})).rejects.toMatchObject({ message: 'Insufficient permissions', status: 403 });
});


test('loadConversation requests the conversation by id', async () => {
  const authorizedRequest = vi.fn().mockResolvedValue({
    conversation: { id: 12, status: 'active', messages: [] },
  });
  const signal = new AbortController().signal;

  const conversation = await loadConversation(authorizedRequest, 12, signal);

  expect(authorizedRequest).toHaveBeenCalledWith('/support/conversations/12', { signal });
  expect(conversation).toEqual({ id: 12, status: 'active', messages: [] });
});

test('loadCustomerContext requests the agent context endpoint', async () => {
  const customerContext = {
    profile: { name: 'Demo', email: 'demo@example.test' },
    orders: [],
    cart: [],
    wishlist: [],
  };
  const authorizedRequest = vi.fn().mockResolvedValue({ customerContext });
  const signal = new AbortController().signal;

  const result = await loadCustomerContext(authorizedRequest, 12, signal);

  expect(authorizedRequest).toHaveBeenCalledWith('/support/agent/conversations/12/context', { signal });
  expect(result).toEqual(customerContext);
});

test('sendAgentMessage posts the message body and returns the created message', async () => {
  const sent = { id: 99, senderType: 'agent', body: 'Hello!', createdAt: '2026-12-22T12:00:00.000Z' };
  const authorizedRequest = vi.fn().mockResolvedValue({ message: sent });

  const result = await sendAgentMessage(authorizedRequest, 12, 'Hello!');

  expect(authorizedRequest).toHaveBeenCalledWith('/support/conversations/12/messages', {
    method: 'POST',
    body: { body: 'Hello!' },
  });
  expect(result).toEqual(sent);
});

test('closeConversation patches the close endpoint and returns the conversation', async () => {
  const closed = { id: 12, status: 'closed' };
  const authorizedRequest = vi.fn().mockResolvedValue({ conversation: closed });

  const result = await closeConversation(authorizedRequest, 12);

  expect(authorizedRequest).toHaveBeenCalledWith('/support/conversations/12/close', {
    method: 'PATCH',
  });
  expect(result).toEqual(closed);
});
