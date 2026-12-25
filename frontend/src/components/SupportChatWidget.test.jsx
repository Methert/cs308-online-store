import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { api, customer, deferred, failure, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

function savedConversation(attachments, guestToken = null) {
  localStorage.setItem('peko-cards-support-chat-v1', JSON.stringify({ conversationId: 8, guestToken }));
  api.overrides.set('GET /api/support/conversations/8', success({
    conversation: { id: 8, status: 'closed', messages: [{ id: 1, senderType: 'agent', attachments }] },
  }));
}

function stubObjectUrls() {
  const createObjectURL = vi.fn(() => 'blob:http://shop.test/file');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = revokeObjectURL;
  });
  return { createObjectURL, revokeObjectURL };
}

test.each([
  ['application/pdf', 'receipt.pdf', 'a'],
  ['image/png', 'card.png', 'img'],
  ['video/mp4', 'video.mp4', 'video'],
])('customers load a %s attachment with their sign-in token and release it on minimize', async (mimeType, fileName, tag) => {
  const user = userEvent.setup();
  const urls = stubObjectUrls();
  api.signIn();
  savedConversation([{ id: 12, fileName, mimeType }]);
  api.overrides.set('GET /api/support/attachments/12', new Response('fixture bytes', { headers: { 'Content-Type': mimeType } }));
  renderShop('/');
  await user.click(await screen.findByRole('button', { name: 'Open live support chat' }));
  const load = await screen.findByRole('button', { name: 'Load ' + fileName });
  expect(api.calls.some(call => call.path === '/api/support/attachments/12')).toBe(false);
  await user.click(load);
  const file = tag === 'video' ? await screen.findByLabelText(fileName)
    : await screen.findByRole(tag === 'a' ? 'link' : 'img', { name: fileName });
  expect(file.getAttribute(tag === 'a' ? 'href' : 'src')).toBe('blob:http://shop.test/file');
  if (tag === 'a') expect(screen.getByRole('link', { name: 'Download' }).download).toBe(fileName);
  const call = api.calls.find(entry => entry.path === '/api/support/attachments/12');
  expect(call.options.headers.Authorization).toBe('Bearer token:99');
  expect(call.url).not.toContain('token');
  await user.click(screen.getByRole('button', { name: 'Minimize support chat' }));
  expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:http://shop.test/file');
});

test('a failed attachment can be retried and HTML is never opened as a PDF', async () => {
  const user = userEvent.setup();
  const urls = stubObjectUrls();
  api.signIn();
  savedConversation([{ id: 4, fileName: 'receipt.pdf', mimeType: 'application/pdf' }]);
  api.overrides.set('GET /api/support/attachments/4', failure('File missing', 404));
  renderShop('/');
  await user.click(await screen.findByRole('button', { name: 'Open live support chat' }));
  await user.click(await screen.findByRole('button', { name: 'Load receipt.pdf' }));
  expect((await screen.findByRole('alert')).textContent).toContain('File missing');
  api.overrides.set('GET /api/support/attachments/4', new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }));
  await user.click(screen.getByRole('button', { name: 'Retry receipt.pdf' }));
  expect(await screen.findByText('The shop returned an invalid file.')).toBeTruthy();
  expect(urls.createObjectURL).not.toHaveBeenCalled();
});

test('signing out cancels an in-flight file request and removes the previous chat', async () => {
  const user = userEvent.setup();
  const urls = stubObjectUrls();
  api.signIn();
  savedConversation([{ id: 3, fileName: 'card.png', mimeType: 'image/png' }]);
  const pending = deferred();
  api.overrides.set('GET /api/support/attachments/3', () => pending.promise);
  renderShop('/');
  await user.click(await screen.findByRole('button', { name: 'Open live support chat' }));
  await user.click(await screen.findByRole('button', { name: 'Load card.png' }));
  const call = api.calls.find(entry => entry.path === '/api/support/attachments/3');
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  await waitFor(() => expect(call.options.signal.aborted).toBe(true));
  pending.resolve(new Response('fixture', { headers: { 'Content-Type': 'image/png' } }));
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(urls.createObjectURL).not.toHaveBeenCalled();
});

test('guest file links use the chat guest token and retain the download option', async () => {
  const user = userEvent.setup();
  savedConversation([{ id: 6, fileName: 'receipt.pdf', mimeType: 'application/pdf' }], 'guest-abc');
  renderShop('/');
  await user.click(await screen.findByRole('button', { name: 'Open live support chat' }));
  const file = await screen.findByRole('link', { name: 'receipt.pdf' });
  expect(file.href).toContain('/api/support/attachments/6?guestToken=guest-abc');
  expect(screen.getByRole('link', { name: 'Download' }).href).toContain('guestToken=guest-abc&download=1');
});

test('guest can open support chat from any page, start a chat, and send a message', async () => {
  const user = userEvent.setup();
  api.overrides.set(
    'POST /api/support/conversations',
    success(
      {
        guestToken: 'guest-abc-123',
        conversation: {
          id: 5,
          status: 'waiting',
          messages: [{ id: 1, senderType: 'customer', body: 'Where is my Pikachu card?' }],
        },
      },
      201,
    ),
  );
  api.overrides.set(
    'POST /api/support/conversations/5/messages',
    success({ message: { id: 2, senderType: 'customer', body: 'Order #42' } }, 201),
  );

  renderShop('/orders');
  await user.click(await screen.findByRole('button', { name: 'Open live support chat' }));
  await user.type(screen.getByPlaceholderText(/Ask about an order/i), 'Where is my Pikachu card?');
  await user.click(screen.getByRole('button', { name: 'Start chat' }));

  expect(await screen.findByText('Where is my Pikachu card?')).toBeTruthy();
  expect(screen.getByText('Waiting for a support agent...')).toBeTruthy();

  await user.type(screen.getByLabelText('Support message'), 'Order #42');
  await user.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Order #42')).toBeTruthy();
});

test('signed-in customer can start and close a support conversation', async () => {
  const user = userEvent.setup();
  api.signIn(customer);
  api.overrides.set('GET /api/orders', success({ orders: [] }));
  api.overrides.set(
    'POST /api/support/conversations',
    success(
      {
        guestToken: null,
        conversation: {
          id: 8,
          status: 'active',
          messages: [{ id: 10, senderType: 'customer', body: 'Need return help' }],
        },
      },
      201,
    ),
  );
  api.overrides.set(
    'PATCH /api/support/conversations/8/close',
    success({
      conversation: {
        id: 8,
        status: 'closed',
        messages: [{ id: 10, senderType: 'customer', body: 'Need return help' }],
      },
    }),
  );

  renderShop('/');
  await user.click(await screen.findByRole('button', { name: 'Open live support chat' }));
  expect(screen.getByText(`Signed in as ${customer.name}`)).toBeTruthy();

  await user.type(screen.getByPlaceholderText(/Ask about an order/i), 'Need return help');
  await user.click(screen.getByRole('button', { name: 'Start chat' }));
  expect(await screen.findByText('Connected with support')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'End' }));
  await waitFor(() => expect(screen.getByText('Conversation closed')).toBeTruthy());
  expect(screen.getByRole('button', { name: 'Start new chat' })).toBeTruthy();
});
