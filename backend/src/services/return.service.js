// Email notifications for return requests (requirement 13).
// SMTP is optional: when SMTP_HOST is not set all emails are silently skipped,
// matching the same behavior as invoice.service.js.

function createReturnService({ prisma }) {
  async function notifySalesManagers({ orderId, userId, totalRefund }) {
    const [customer, managers] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
      prisma.user.findMany({
        where:  { role: 'sales_manager' },
        select: { email: true, name: true },
      }),
    ]);

    const customerName = customer?.name ?? `Customer #${userId}`;

    // Issue 56: send all manager emails even if one fails.
    await Promise.allSettled(
      managers.map((manager) =>
        sendEmail({
          to:      manager.email,
          subject: `New return request – Order #${orderId}`,
          text: [
            `Dear ${manager.name},`,
            '',
            `A new return request has been submitted.`,
            `Customer:      ${customerName}`,
            `Order:         #${orderId}`,
            `Total refund:  $${totalRefund.toFixed(2)}`,
            '',
            'Please review and approve or reject it in the sales manager dashboard.',
          ].join('\n'),
        }).catch((err) =>
          console.error(`Return notification failed for manager ${manager.email}:`, err.message),
        ),
      ),
    );
  }

  async function notifyCustomer({ customerEmail, customerName, orderId, refundAmount, action }) {
    const approved = action === 'approve';
    await sendEmail({
      to:      customerEmail,
      subject: `Return request ${approved ? 'approved' : 'rejected'} – Order #${orderId}`,
      text: [
        `Dear ${customerName},`,
        '',
        approved
          ? `Your return request for order #${orderId} has been approved. A refund of $${refundAmount.toFixed(2)} will be processed shortly.`
          : `We regret to inform you that your return request for order #${orderId} has been rejected. Please contact our support team if you have questions.`,
        '',
        'Thank you for shopping with us.',
      ].join('\n'),
    });
  }

  return { notifySalesManagers, notifyCustomer };
}

async function sendEmail({ to, subject, text }) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  if (!SMTP_HOST) return;

  const nodemailer  = require('nodemailer');
  const transporter = nodemailer.createTransport({
    host:   SMTP_HOST,
    port:   Number(SMTP_PORT) || 587,
    secure: Number(SMTP_PORT) === 465,
    auth:   SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
  });

  await transporter.sendMail({ from: SMTP_FROM || SMTP_USER, to, subject, text });
}

module.exports = { createReturnService };
