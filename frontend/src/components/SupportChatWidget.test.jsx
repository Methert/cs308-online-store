import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { api, customer, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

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
  await user.click(screen.getByRole('button', { name: 'Open live support chat' }));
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
  await user.click(screen.getByRole('button', { name: 'Open live support chat' }));
  expect(screen.getByText(`Signed in as ${customer.name}`)).toBeTruthy();

  await user.type(screen.getByPlaceholderText(/Ask about an order/i), 'Need return help');
  await user.click(screen.getByRole('button', { name: 'Start chat' }));
  expect(await screen.findByText('Connected with support')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'End' }));
  await waitFor(() => expect(screen.getByText('Conversation closed')).toBeTruthy());
  expect(screen.getByRole('button', { name: 'Start new chat' })).toBeTruthy();
});