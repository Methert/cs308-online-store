import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { api, customer, failure, response, success } from '../test/api-fixture.js';
import { renderShop } from '../test/render-shop.jsx';

const manager = { ...customer, id: 7, name: 'Demo Manager', email: 'pm@pokeshop.test', role: 'product_manager' };
const set151 = { id: 3, name: '151', description: null, setCode: 'sv03.5', series: 'Scarlet & Violet', releaseDate: '2023-09-22', productCount: 8 };
const promos = { id: 4, name: 'Promos', description: null, setCode: null, series: null, releaseDate: null, productCount: 0 };

async function openCategories(categories = [set151, promos]) {
  const user = userEvent.setup();
  api.signIn(manager);
  api.overrides.set('GET /api/products/manage', success({ products: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 1 } }));
  api.overrides.set('GET /api/categories', success({ categories }));
  renderShop('/manage');
  // the page loads the products and the categories together
  await screen.findByRole('button', { name: 'Add product' });
  await user.click(screen.getByRole('button', { name: 'Categories' }));
  return user;
}

function names() {
  return screen.getAllByRole('rowheader').map(cell => cell.textContent);
}

test('the categories tab lists the card sets, empty fields show a line', async () => {
  await openCategories();
  expect(names()).toEqual(['151', 'Promos']);
  const [, first, second] = screen.getAllByRole('row');
  expect(within(first).getAllByRole('cell').slice(0, 4).map(cell => cell.textContent)).toEqual(['sv03.5', 'Scarlet & Violet', 'Sep 22, 2023', '8']);
  expect(within(second).getAllByRole('cell').slice(0, 4).map(cell => cell.textContent)).toEqual(['-', '-', '-', '0']);
});

test('without any category the tab says what to do', async () => {
  await openCategories([]);
  expect(screen.getByRole('heading', { name: 'No categories' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Add category' })).toBeTruthy();
});

test('a new category is checked, added and can be chosen for a product', async () => {
  const user = await openCategories();
  api.overrides.set('POST /api/categories', ({ body }) => {
    if (body.name === '151') return failure('Category with this name already exists', 409);
    return success({ category: { ...body, id: 5, setCode: null, description: null, productCount: 0 } }, 201);
  });
  await user.click(screen.getByRole('button', { name: 'Add category' }));
  const form = within(screen.getByRole('dialog', { name: 'Add a category' }));
  await user.click(form.getByRole('button', { name: 'Add category' }));
  expect(form.getByRole('alert').textContent).toBe('Name is required.');
  expect(api.calls.some(call => call.method === 'POST' && call.path === '/api/categories')).toBe(false);

  // the server knows which names are used
  await user.type(form.getByLabelText('Name'), '151');
  await user.click(form.getByRole('button', { name: 'Add category' }));
  expect((await form.findByText('Category with this name already exists'))).toBeTruthy();

  await user.clear(form.getByLabelText('Name'));
  await user.type(form.getByLabelText('Name'), 'Jungle');
  await user.type(form.getByLabelText('Series (optional)'), 'Base');
  await user.click(form.getByRole('button', { name: 'Add category' }));
  expect(await screen.findByText('Jungle was added.')).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: 'Add a category' })).toBeNull();
  expect(names()).toEqual(['151', 'Promos', 'Jungle']);
  expect(api.calls.filter(call => call.method === 'POST' && call.path === '/api/categories').at(-1).body).toEqual({
    name: 'Jungle', setCode: '', series: 'Base', releaseDate: null, description: '',
  });

  await user.click(screen.getByRole('button', { name: 'Products' }));
  await user.click(screen.getByRole('button', { name: 'Add product' }));
  expect(screen.getByRole('option', { name: 'Jungle' })).toBeTruthy();
});

test('editing starts with the saved values and shows what the server did not accept', async () => {
  const user = await openCategories();
  api.overrides.set('PATCH /api/categories/3', ({ body }) => {
    if (body.setCode.length > 50) return failure('Validation failed', 400, [{ field: 'setCode', message: 'Set code must be at most 50 characters' }]);
    return success({ category: { ...set151, ...body } });
  });
  await user.click(screen.getByRole('button', { name: 'Edit 151' }));
  const form = within(screen.getByRole('dialog', { name: 'Edit 151' }));
  expect(form.getByLabelText('Set code (optional)').value).toBe('sv03.5');
  expect(form.getByLabelText('Release date (optional)').value).toBe('2023-09-22');
  await user.clear(form.getByLabelText('Set code (optional)'));
  await user.type(form.getByLabelText('Set code (optional)'), 'x'.repeat(51));
  await user.click(form.getByRole('button', { name: 'Save changes' }));
  expect((await form.findByRole('alert')).textContent).toBe('Set code must be at most 50 characters');

  await user.clear(form.getByLabelText('Set code (optional)'));
  await user.type(form.getByLabelText('Set code (optional)'), 'sv03.5');
  await user.clear(form.getByLabelText('Name'));
  await user.type(form.getByLabelText('Name'), 'Pokémon 151');
  await user.click(form.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText('Pokémon 151 was saved.')).toBeTruthy();
  expect(names()).toEqual(['Pokémon 151', 'Promos']);
});

test('deleting asks first, and a category with cards is kept with the reason', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const user = await openCategories();
  api.overrides.set('DELETE /api/categories/3', failure('Category still has products; move them to another category first', 409));
  api.overrides.set('DELETE /api/categories/4', response(null, 204));

  await user.click(screen.getByRole('button', { name: 'Delete Promos' }));
  expect(api.calls.some(call => call.method === 'DELETE')).toBe(false);

  await user.click(screen.getByRole('button', { name: 'Delete 151' }));
  expect((await screen.findByRole('alert')).textContent).toBe('151: Category still has products; move them to another category first');
  expect(names()).toEqual(['151', 'Promos']);

  await user.click(screen.getByRole('button', { name: 'Delete Promos' }));
  expect(await screen.findByText('Promos was deleted.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(names()).toEqual(['151']);
  expect(confirm).toHaveBeenCalledTimes(3);
});
