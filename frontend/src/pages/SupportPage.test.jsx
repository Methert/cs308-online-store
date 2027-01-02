import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { formatTime } from '../state/support-api.js';
import { api, customer, deferred, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const supportAgent = { ...customer, id: 9, name: 'Support Agent', email: 'support@pokeshop.test', role: 'support_agent' };

afterEach(() => {
  vi.useRealTimers();
});

// the queue the way GET /api/support/agent/queue sends it: waiting chats oldest first, each with its newest message
function fakeQueue() {
  const queue = {
    waiting: [
      { id: 21, customerId: null, guestName: 'Misty', status: 'waiting', agentId: null, claimedAt: null, createdAt: '2026-12-18T09:00:00.000Z',
        customer: null, messages: [{ id: 301, senderType: 'customer', body: 'Hi! Do you ship to Izmir?', createdAt: '2026-12-18T09:00:00.000Z' }] },
      // the customer only sent a photo, so the message has no text
      { id: 22, customerId: 99, guestName: null, status: 'waiting', agentId: null, claimedAt: null, createdAt: '2026-12-18T09:05:00.000Z',
        customer: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test' },
        messages: [{ id: 302, senderType: 'customer', body: null, createdAt: '2026-12-18T09:05:00.000Z' }] },
    ],
    active: [],
  };
  api.overrides.set('GET /api/support/agent/queue', () => success(queue));
  return queue;
}

// A fake agent stream: the test sends events and the page reads them like the real stream.
// Every connection gets a new stream (StrictMode connects twice), send() goes to the newest one.
function fakeStream() {
  const stream = { connections: 0 };
  api.overrides.set('GET /api/support/agent/stream', ({ options }) => {
    stream.connections += 1;
    const encoder = new TextEncoder();
    const ready = [];
    // the read() that waits for the next piece
    let waiting = null;
    const give = result => {
      if (waiting) waiting.resolve(result);
      else ready.push(result);
      waiting = null;
    };
    // like a real fetch, leaving the page stops the reading
    options.signal?.addEventListener('abort', () => waiting?.reject(new DOMException('The user aborted a request.', 'AbortError')));
    stream.send = (name, data = {}) => give({ done: false, value: encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`) });
    stream.end = () => give({ done: true });
    const reader = {
      read: () => (ready.length ? Promise.resolve(ready.shift()) : new Promise((resolve, reject) => { waiting = { resolve, reject }; })),
      cancel: async () => give({ done: true }),
    };
    return { ok: true, status: 200, body: { getReader: () => reader } };
  });
  return stream;
}

function chatNumbers(tableName) {
  const table = screen.getByRole('table', { name: tableName });
  return within(table).getAllByRole('rowheader').map(cell => cell.textContent);
}

test('a customer cannot open the support queue', async () => {
  api.signIn(customer);
  renderShop('/support');
  expect(await screen.findByRole('heading', { name: 'Support agent access required' })).toBeTruthy();
  expect(api.calls.some(call => call.path.startsWith('/api/support/agent'))).toBe(false);
});

test('the waiting chats are shown oldest first with who wrote and the last message', async () => {
  api.signIn(supportAgent);
  fakeQueue();
  fakeStream();
  renderShop('/support');
  await screen.findByRole('table', { name: 'Waiting chats' });
  expect(chatNumbers('Waiting chats')).toEqual(['#21', '#22']);
  expect(screen.getByRole('heading', { name: 'Waiting chats (2)' })).toBeTruthy();
  const [, guest, member] = within(screen.getByRole('table', { name: 'Waiting chats' })).getAllByRole('row');
  expect(within(guest).getByText('Misty')).toBeTruthy();
  expect(within(guest).getByText('Not signed in')).toBeTruthy();
  expect(within(guest).getByText('Hi! Do you ship to Izmir?')).toBeTruthy();
  expect(within(guest).getByText(formatTime('2026-12-18T09:00:00.000Z'))).toBeTruthy();
  expect(within(member).getByText('Demo Customer')).toBeTruthy();
  expect(within(member).getByText('Customer · ID 99')).toBeTruthy();
  expect(within(member).getByText('Sent a file')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'You have no open chats' })).toBeTruthy();
  // the stream needs the sign-in token like the other agent requests
  const streamCall = api.calls.find(call => call.path === '/api/support/agent/stream');
  expect(streamCall.options.headers.Authorization).toBe('Bearer token:9');
});

test('a new chat shows up without refreshing when the stream tells about it', async () => {
  api.signIn(supportAgent);
  const queue = fakeQueue();
  const stream = fakeStream();
  renderShop('/support');
  await screen.findByRole('table', { name: 'Waiting chats' });
  expect(screen.getByText('Connecting to live updates...')).toBeTruthy();
  await act(async () => stream.send('connected'));
  expect(await screen.findByText('Live: new chats show up here without refreshing.')).toBeTruthy();

  // a guest without a name starts a chat in another browser
  queue.waiting.push({ id: 23, customerId: null, guestName: null, status: 'waiting', agentId: null, claimedAt: null, createdAt: '2026-12-18T09:20:00.000Z',
    customer: null, messages: [{ id: 303, senderType: 'customer', body: 'Is this Pikachu near mint?', createdAt: '2026-12-18T09:20:00.000Z' }] });
  await act(async () => stream.send('queue_added', { conversationId: 23 }));
  expect(await screen.findByText('Is this Pikachu near mint?')).toBeTruthy();
  expect(chatNumbers('Waiting chats')).toEqual(['#21', '#22', '#23']);
  expect(screen.getByRole('button', { name: 'Claim chat #23 with Guest' })).toBeTruthy();
});

test('claiming a chat moves it to my chats', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  const queue = fakeQueue();
  fakeStream();
  api.overrides.set('PATCH /api/support/agent/conversations/21/claim', () => {
    const [chat] = queue.waiting.splice(0, 1);
    const claimed = { ...chat, status: 'active', agentId: 9, claimedAt: '2026-12-18T09:10:00.000Z' };
    queue.active.push(claimed);
    return success({ conversation: claimed, customerContext: null });
  });
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Claim chat #21 with Misty' }));
  expect(await screen.findByText('You claimed chat #21 with Misty. It is now in My chats.')).toBeTruthy();
  await screen.findByRole('table', { name: 'My chats' });
  expect(chatNumbers('My chats')).toEqual(['#21']);
  expect(screen.getByText(formatTime('2026-12-18T09:10:00.000Z'))).toBeTruthy();
  expect(chatNumbers('Waiting chats')).toEqual(['#22']);
  expect(screen.getByRole('heading', { name: 'My chats (1)' })).toBeTruthy();
});

test('a chat that another agent claimed first shows the reason and leaves the list', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  const queue = fakeQueue();
  fakeStream();
  api.overrides.set('PATCH /api/support/agent/conversations/22/claim', () => {
    // another agent was a moment faster
    queue.waiting.splice(1, 1);
    return failure('Conversation has already been claimed by another agent', 409);
  });
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Claim chat #22 with Demo Customer' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Chat #22: Conversation has already been claimed by another agent');
  await waitFor(() => expect(chatNumbers('Waiting chats')).toEqual(['#21']));
  expect(screen.getByRole('heading', { name: 'My chats (0)' })).toBeTruthy();
});

test('a chat that another agent claims leaves this queue at once', async () => {
  api.signIn(supportAgent);
  const queue = fakeQueue();
  const stream = fakeStream();
  renderShop('/support');
  await screen.findByRole('button', { name: 'Claim chat #21 with Misty' });
  // the other agent's page claimed it, the stream tells every agent
  queue.waiting.splice(0, 1);
  await act(async () => stream.send('queue_claimed', { conversationId: 21, agentId: 12 }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Claim chat #21 with Misty' })).toBeNull());
  expect(chatNumbers('Waiting chats')).toEqual(['#22']);
});

test('when the live stream stops the page says so and connects again', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.signIn(supportAgent);
  fakeQueue();
  const stream = fakeStream();
  renderShop('/support');
  await screen.findByRole('table', { name: 'Waiting chats' });
  await act(async () => stream.send('connected'));
  await screen.findByText('Live: new chats show up here without refreshing.');
  const connections = stream.connections;

  // for example the API was restarted
  await act(async () => stream.end());
  expect(await screen.findByText('Live updates stopped. Trying again in a few seconds...')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(stream.connections).toBe(connections + 1);
  await act(async () => stream.send('connected'));
  expect(await screen.findByText('Live: new chats show up here without refreshing.')).toBeTruthy();
});

test('a stream that stays quiet is opened again without saying it stopped', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.signIn(supportAgent);
  const queue = fakeQueue();
  const stream = fakeStream();
  renderShop('/support');
  await screen.findByRole('table', { name: 'Waiting chats' });
  await act(async () => stream.send('connected'));
  await screen.findByText('Live: new chats show up here without refreshing.');
  const connections = stream.connections;

  // no chat came for 30 seconds, the stream could be dead without being closed
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(stream.connections).toBe(connections + 1);
  expect(screen.getByText('Live: new chats show up here without refreshing.')).toBeTruthy();

  // the new stream is the one that is read now
  queue.waiting.push({ id: 23, customerId: null, guestName: 'Brock', status: 'waiting', agentId: null, claimedAt: null, createdAt: '2026-12-18T09:40:00.000Z',
    customer: null, messages: [{ id: 304, senderType: 'customer', body: 'Do you have sealed booster boxes?', createdAt: '2026-12-18T09:40:00.000Z' }] });
  await act(async () => stream.send('queue_added', { conversationId: 23 }));
  expect(await screen.findByText('Do you have sealed booster boxes?')).toBeTruthy();
});

test('a support queue that could not be loaded can be loaded again', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  fakeStream();
  api.overrides.set('GET /api/support/agent/queue', failure('The database is not reachable', 503));
  renderShop('/support');
  expect((await screen.findByRole('alert')).textContent).toContain('The support queue could not be loaded. The database is not reachable');
  fakeQueue();
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('table', { name: 'Waiting chats' });
  expect(chatNumbers('Waiting chats')).toEqual(['#21', '#22']);
});


test('support agent can open an active chat, view customer context, reply, and close it', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  fakeStream();

  const activeChat = {
    id: 22,
    customerId: 99,
    guestName: null,
    status: 'active',
    agentId: supportAgent.id,
    claimedAt: '2026-12-18T09:10:00.000Z',
    createdAt: '2026-12-18T09:05:00.000Z',
    customer: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test' },
    messages: [
      { id: 302, senderType: 'customer', body: 'Where is my order?', createdAt: '2026-12-18T09:05:00.000Z' },
    ],
  };

  let closed = false;
  api.overrides.set('GET /api/support/agent/queue', () =>
    success({ waiting: [], active: closed ? [] : [activeChat] }),
  );
  api.overrides.set('GET /api/support/conversations/22', () =>
    success({ conversation: activeChat }),
  );
  api.overrides.set('GET /api/support/agent/conversations/22/context', () =>
    success({
      customerContext: {
        profile: { id: 99, name: 'Demo Customer', email: 'customer@pokeshop.test' },
        orders: [{ id: 1001 }],
        cart: [],
        wishlist: [],
      },
    }),
  );
  api.overrides.set('POST /api/support/conversations/22/messages', ({ body }) => {
    const sent = {
      id: 303,
      senderType: 'agent',
      body: body.body,
      createdAt: '2026-12-18T09:15:00.000Z',
    };
    activeChat.messages.push(sent);
    return success({ message: sent });
  });
  api.overrides.set('PATCH /api/support/conversations/22/close', () => {
    closed = true;
    return success({ conversation: { ...activeChat, status: 'closed' } });
  });

  renderShop('/support');

  await user.click(await screen.findByRole('button', { name: 'Open chat #22 with Demo Customer' }));

  const panel = await screen.findByLabelText('Chat #22');
  expect(within(panel).getByText('Customer context')).toBeTruthy();
  expect(within(panel).getByText('Demo Customer (customer@pokeshop.test)')).toBeTruthy();
  expect(within(panel).getByText('Orders: 1')).toBeTruthy();
  expect(within(panel).getByText(/Where is my order\?/)).toBeTruthy();

  await user.type(within(panel).getByPlaceholderText('Type a reply...'), 'It ships tomorrow!');
  await user.click(within(panel).getByRole('button', { name: 'Send' }));
  expect(await within(panel).findByText(/It ships tomorrow!/)).toBeTruthy();

  await user.click(within(panel).getByRole('button', { name: 'Close chat' }));
  await waitFor(() => expect(screen.queryByLabelText('Chat #22')).toBeNull());
  expect(screen.getByText('Closed chat #22.')).toBeTruthy();
});

test('an opened chat comes into view and its message list stays at the newest message', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  const queue = fakeQueue();
  const stream = fakeStream();
  // jsdom has no layout, so the scrolling is faked: every message is 50px high
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function height() { return this.children.length * 50; });
  const chat = {
    ...queue.waiting[0], status: 'active', agentId: 9, claimedAt: '2026-12-18T09:10:00.000Z',
    messages: [
      { id: 301, senderType: 'customer', body: 'Hi! Do you ship to Izmir?', createdAt: '2026-12-18T09:00:00.000Z' },
      { id: 305, senderType: 'agent', body: 'Yes, in two days.', createdAt: '2026-12-18T09:11:00.000Z' },
    ],
  };
  queue.waiting.splice(0, 1);
  queue.active.push(chat);
  api.overrides.set('GET /api/support/conversations/21', () => success({ conversation: chat }));
  api.overrides.set('GET /api/support/agent/conversations/21/context', success({ customerContext: null }));
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Open chat #21 with Misty' }));

  const panel = await screen.findByRole('region', { name: 'Chat #21' });
  expect(Element.prototype.scrollIntoView.mock.contexts).toEqual([panel]);
  const list = within(panel).getByRole('list');
  expect(list.scrollTop).toBe(100);
  // the two sides look different, so the agent sees who wrote
  const [first, second] = within(list).getAllByRole('listitem');
  expect(within(first).getByText('Misty')).toBeTruthy();
  expect(first.className).toContain('from-customer');
  expect(within(second).getByText('You')).toBeTruthy();
  expect(second.className).toContain('from-agent');

  // a new message moves the list down again, but not the whole page
  chat.messages = [...chat.messages, { id: 306, senderType: 'customer', body: 'Great, thanks!', createdAt: '2026-12-18T09:12:00.000Z' }];
  await act(async () => stream.send('queue_updated', { conversationId: 21 }));
  expect(await within(panel).findByText('Great, thanks!')).toBeTruthy();
  expect(list.scrollTop).toBe(150);
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  delete Element.prototype.scrollIntoView;
});

// two chats the agent already claimed, both can be opened from My chats
function fakeTwoChats() {
  const queue = fakeQueue();
  const chats = queue.waiting.splice(0, 2).map(chat => ({ ...chat, status: 'active', agentId: 9, claimedAt: '2026-12-18T09:10:00.000Z' }));
  queue.active.push(...chats);
  for (const chat of chats) {
    api.overrides.set(`GET /api/support/conversations/${chat.id}`, () => success({ conversation: chat }));
    api.overrides.set(`GET /api/support/agent/conversations/${chat.id}/context`, success({ customerContext: null }));
    api.overrides.set(`POST /api/support/conversations/${chat.id}/messages`, ({ body }) => {
      const sent = { id: 400 + chat.messages.length, senderType: 'agent', body: body.body, createdAt: '2026-12-18T09:15:00.000Z' };
      chat.messages = [...chat.messages, sent];
      return success({ message: sent });
    });
  }
  return { queue, chats };
}

test('opening another chat clears the old one and the unsent reply', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  const { chats } = fakeTwoChats();
  fakeStream();
  // the second chat loads slowly
  const slow = deferred();
  api.overrides.set('GET /api/support/conversations/22', () => slow.promise.then(() => success({ conversation: chats[1] })));
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Open chat #21 with Misty' }));
  const first = await screen.findByRole('region', { name: 'Chat #21' });
  await user.type(within(first).getByRole('textbox', { name: 'Reply' }), 'Your refund is on its way');

  // nothing can be sent until the new chat is on the screen
  await user.click(screen.getByRole('button', { name: 'Open chat #22 with Demo Customer' }));
  expect(screen.getByText('Loading chat...')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Chat #21' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();

  slow.resolve();
  const second = await screen.findByRole('region', { name: 'Chat #22' });
  expect(within(second).getByRole('heading', { name: 'Chat #22 — Demo Customer' })).toBeTruthy();
  expect(within(second).getByRole('textbox', { name: 'Reply' }).value).toBe('');
  await user.type(within(second).getByRole('textbox', { name: 'Reply' }), 'Thanks for the photo!');
  await user.click(within(second).getByRole('button', { name: 'Send' }));
  expect(await within(second).findByText('Thanks for the photo!')).toBeTruthy();
  const sent = api.calls.filter(call => call.method === 'POST' && call.path.startsWith('/api/support/conversations/'));
  expect(sent.map(call => call.path)).toEqual(['/api/support/conversations/22/messages']);
});

test('the chat cannot be changed while a reply is being sent', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  fakeTwoChats();
  fakeStream();
  const answer = deferred();
  api.overrides.set('POST /api/support/conversations/21/messages', () => answer.promise);
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Open chat #21 with Misty' }));
  await user.type(await screen.findByRole('textbox', { name: 'Reply' }), 'Yes, we do.');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  const other = screen.getByRole('button', { name: 'Open chat #22 with Demo Customer' });
  expect(other.disabled).toBe(true);
  answer.resolve(success({ message: { id: 401, senderType: 'agent', body: 'Yes, we do.', createdAt: '2026-12-18T09:15:00.000Z' } }));
  await waitFor(() => expect(other.disabled).toBe(false));
});

test('a chat that could not be loaded can be opened again', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  const { chats } = fakeTwoChats();
  fakeStream();
  api.overrides.set('GET /api/support/conversations/21', failure('The database is not reachable', 503));
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Open chat #21 with Misty' }));
  expect((await screen.findByRole('alert')).textContent).toBe('The database is not reachable');
  expect(screen.queryByText('Loading chat...')).toBeNull();
  api.overrides.set('GET /api/support/conversations/21', success({ conversation: chats[0] }));
  await user.click(screen.getByRole('button', { name: 'Open chat #21 with Misty' }));
  expect(await screen.findByRole('region', { name: 'Chat #21' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('when the customer ends the chat the agent sees it and cannot write any more', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  const { queue, chats } = fakeTwoChats();
  const stream = fakeStream();
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Open chat #21 with Misty' }));
  const panel = await screen.findByRole('region', { name: 'Chat #21' });
  expect(within(panel).queryByText('This chat is closed.')).toBeNull();

  // the customer clicks End in the chat widget
  chats[0].status = 'closed';
  queue.active.splice(0, 1);
  await act(async () => stream.send('queue_closed', { conversationId: 21 }));
  expect(await within(panel).findByText('This chat is closed.')).toBeTruthy();
  expect(within(panel).queryByRole('textbox', { name: 'Reply' })).toBeNull();
  expect(within(panel).queryByRole('button', { name: 'Close chat' })).toBeNull();
  // the messages can still be read until the agent hides them
  expect(within(panel).getByText('Hi! Do you ship to Izmir?')).toBeTruthy();
  await user.click(within(panel).getByRole('button', { name: 'Hide chat' }));
  expect(screen.queryByRole('region', { name: 'Chat #21' })).toBeNull();
  expect(chatNumbers('My chats')).toEqual(['#22']);
});

test('a reply to a chat that was just ended says why and closes the reply box', async () => {
  const user = userEvent.setup();
  api.signIn(supportAgent);
  const { chats } = fakeTwoChats();
  // no event comes, for example the live stream is down
  fakeStream();
  api.overrides.set('POST /api/support/conversations/21/messages', () => {
    chats[0].status = 'closed';
    return failure('This conversation is closed', 409);
  });
  renderShop('/support');
  await user.click(await screen.findByRole('button', { name: 'Open chat #21 with Misty' }));
  await user.type(await screen.findByRole('textbox', { name: 'Reply' }), 'Yes, we do.');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect((await screen.findByRole('alert')).textContent).toBe('This conversation is closed');
  expect(await screen.findByText('This chat is closed.')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Reply' })).toBeNull();
});
