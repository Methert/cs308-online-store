import { toCents } from './inventory.js';

// The products API uses its own field names and dollar prices (12.9).
// The management page keeps short names and cents (1290), like the rest of the shop.
export function fromServerProduct(product) {
  return {
    id: product.id,
    categoryId: product.category?.id ?? null,
    name: product.name,
    model: product.model,
    serial: product.serialNumber,
    rarity: product.rarity,
    condition: product.condition,
    price: toCents(product.price),
    // null = no cost, the revenue page counts half of the price then (Req. 11)
    cost: product.cost === null ? null : toCents(product.cost),
    stock: product.stockQuantity,
    warranty: product.warrantyStatus,
    distributor: product.distributor,
    description: product.description,
    isActive: product.isActive,
  };
}

// body for POST /api/products and PATCH /api/products/:id
// The price and the stock are not in it, only POST takes them. After that the sales manager changes
// the price (see sales-api.js) and the stock has its own request, /api/products/:id/stock.
export function toServerProduct(values) {
  return {
    categoryId: Number(values.categoryId),
    name: values.name.trim(),
    model: values.model.trim(),
    serialNumber: values.serial.trim(),
    rarity: values.rarity.trim(),
    condition: values.condition,
    description: values.description.trim(),
    cost: values.cost === '' ? null : Number(values.cost),
    warrantyStatus: values.warranty.trim(),
    distributor: values.distributor.trim(),
  };
}
