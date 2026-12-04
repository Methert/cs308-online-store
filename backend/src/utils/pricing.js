// Price after the sales manager's discount (requirement 11).
// The rule is written in prisma/schema.prisma (products.discount_percent):
//   the customer pays round(price × (100 - discountPercent) / 100, 2)
// The math is done in whole cents, so 0.1 + 0.2 style rounding errors cannot creep in.
function discountedPrice(price, discountPercent = 0) {
  const cents = Math.round(Number(price) * 100);
  const percent = Number(discountPercent) || 0;
  return Math.round((cents * (100 - percent)) / 100) / 100;
}

module.exports = { discountedPrice };
