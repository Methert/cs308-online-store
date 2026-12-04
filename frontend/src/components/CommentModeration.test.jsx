import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';
import { api, customer, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const manager = {
  ...customer,
  id: 7,
  name: 'Demo Manager',
  email: 'pm@pokeshop.test',
  role: 'product_manager',
};

test('product manager can view, approve, and reject pending comments', async () => {
  const user = userEvent.setup();
  api.signIn(manager);
  api.overrides.set(
    'GET /api/products/manage',
    success({ products: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 1 } }),
  );
  api.overrides.set('GET /api/categories', success({ categories: [] }));
  api.overrides.set(
    'GET /api/reviews/moderation/pending',
    success({
      reviews: [
        {
          id: 1,
          productId: 42,
          userId: 5,
          rating: 5,
          comment: 'Mint Pikachu card!',
          product: { id: 42, name: 'Pikachu' },
          user: { id: 5, name: 'Misty' },
        },
        {
          id: 2,
          productId: 43,
          userId: 6,
          rating: 2,
          comment: 'Spam link here',
          product: { id: 43, name: 'Charizard' },
          user: { id: 6, name: 'Brock' },
        },
      ],
    }),
  );
  api.overrides.set('PATCH /api/reviews/1/moderate', success({ review: { id: 1, commentStatus: 'approved' } }));
  api.overrides.set('PATCH /api/reviews/2/moderate', success({ review: { id: 2, commentStatus: 'rejected' } }));

  renderShop('/manage');
  await user.click(await screen.findByRole('button', { name: 'Comments' }));

  expect(await screen.findByText('Mint Pikachu card!')).toBeTruthy();
  expect(screen.getByText('Spam link here')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Approve comment 1' }));
  await waitFor(() => expect(screen.queryByText('Mint Pikachu card!')).toBeNull());
  expect(screen.getByText('Approved comment for Pikachu.')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Reject comment 2' }));
  await waitFor(() => expect(screen.queryByText('Spam link here')).toBeNull());
  expect(screen.getByText('Rejected comment for Charizard.')).toBeTruthy();

  expect(api.calls.find((c) => c.method === 'PATCH' && c.path === '/api/reviews/1/moderate')?.body).toEqual({
    decision: 'approved',
  });
  expect(api.calls.find((c) => c.method === 'PATCH' && c.path === '/api/reviews/2/moderate')?.body).toEqual({
    decision: 'rejected',
  });
});