// Emails the customers who have a card on their wish list when it gets a discount
// (requirement 11). It uses the same SMTP settings as the invoice email (invoice.service.js):
// SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM. Without SMTP_HOST no mail is sent.
//
// One failed email (for example a wrong address) never stops the others or the discount itself.

function buildMessage({ user, product, discountPercent, newPrice }) {
  const oldPrice = Number(product.price).toFixed(2);
  return {
    to: user.email,
    subject: `${product.name} is now ${discountPercent}% off`,
    text: [
      `Dear ${user.name},`,
      '',
      `A card on your wish list is on sale: ${product.name} (${product.model}).`,
      `Old price: $${oldPrice}`,
      `New price: $${newPrice.toFixed(2)} (${discountPercent}% off)`,
      '',
      'Thank you for shopping with us!',
    ].join('\n'),
  };
}

function createDiscountNotifier({ env = process.env, createTransport, logger = console } = {}) {
  return {
    // Returns how many emails really went out.
    async notify({ users, product, discountPercent, newPrice }) {
      if (!env.SMTP_HOST || users.length === 0) return { emailsSent: 0 };

      // Loaded only when needed, like in invoice.service.js.
      const makeTransport = createTransport ?? require('nodemailer').createTransport;
      const transporter = makeTransport({
        host: env.SMTP_HOST,
        port: Number(env.SMTP_PORT) || 587,
        secure: Number(env.SMTP_PORT) === 465,
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      });

      const results = await Promise.allSettled(
        users.map((user) =>
          transporter.sendMail({
            from: env.SMTP_FROM || env.SMTP_USER,
            ...buildMessage({ user, product, discountPercent, newPrice }),
          }),
        ),
      );

      const failed = results.filter((result) => result.status === 'rejected');
      if (failed.length > 0) {
        logger.error(
          `Discount email failed for ${failed.length} of ${users.length} users (product ${product.id})`,
        );
      }
      return { emailsSent: results.length - failed.length };
    },
  };
}

module.exports = { createDiscountNotifier, buildMessage };
