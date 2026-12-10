// The distributor is its own table, but the API still sends and takes the distributor's name.
const { toPublicProduct } = require('../src/services/product.service');
const { createProductRepository } = require('../src/repositories/product.repository');

const product = {
  id: 1,
  name: 'Abra',
  price: '2.00',
  discountPercent: 0,
  stockQuantity: 3,
  category: { id: 1, name: 'Base Set' },
};

test('the API sends the name of the distributors row', () => {
  const body = toPublicProduct({ ...product, distributor: { name: 'Anatolia TCG Supply' } });
  expect(body.distributor).toBe('Anatolia TCG Supply');
});

test('a product without a loaded distributor sends null', () => {
  expect(toPublicProduct(product).distributor).toBeNull();
});

describe('saving a product with a distributor name', () => {
  function fakePrisma() {
    return {
      distributor: { upsert: jest.fn(async () => ({ id: 7 })) },
      product: {
        create: jest.fn(async ({ data }) => ({ id: 1, ...data })),
        update: jest.fn(async () => ({})),
        findUnique: jest.fn(async () => ({ id: 1 })),
      },
      orderItem: { groupBy: jest.fn(async () => []) },
    };
  }

  test('create finds or makes the distributor and stores its id', async () => {
    const prisma = fakePrisma();
    await createProductRepository(prisma).create({ name: 'Abra', distributor: '  New Seller ' });
    expect(prisma.distributor.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { name: 'New Seller' }, create: { name: 'New Seller' } }),
    );
    expect(prisma.product.create.mock.calls[0][0].data).toEqual({
      name: 'Abra',
      distributorId: 7,
    });
  });

  test('an update without a distributor leaves it alone', async () => {
    const prisma = fakePrisma();
    await createProductRepository(prisma).update(1, { stockQuantity: 2 });
    expect(prisma.distributor.upsert).not.toHaveBeenCalled();
    expect(prisma.product.update.mock.calls[0][0].data).toEqual({ stockQuantity: 2 });
  });
});
