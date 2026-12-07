// Endpoints under /api/support (Requirement 13: Real-time chat + Agent queue)
const express = require('express');
const { validateBody } = require('../middleware/validateBody');
const {
  startConversationSchema,
  sendMessageSchema,
  parseId,
} = require('../validators/support.schemas');

function createSupportRouter({
  supportService,
  supportHub,
  authenticate,
  optionalAuthenticate,
  requireRole,
  ROLES,
}) {
  const router = express.Router();
  const agentOnly = [authenticate, requireRole(ROLES.SUPPORT_AGENT)];

  function readGuestToken(req) {
    return req.get('x-guest-token') || req.query.guestToken || req.body?.guestToken || null;
  }

  // Start or resume a chat (guest or signed-in customer)
  router.post(
    '/conversations',
    optionalAuthenticate,
    validateBody(startConversationSchema),
    async (req, res) => {
      const { conversation, guestToken } = await supportService.startOrResume({
        user: req.user ?? null,
        guestToken: readGuestToken(req),
        guestName: req.body.guestName,
        initialMessage: req.body.message,
      });
      res.status(201).json({ data: { conversation, guestToken } });
    },
  );

  // Get conversation history (and customer context if support agent)
  router.get('/conversations/:id', optionalAuthenticate, async (req, res) => {
    const conversationId = parseId(req.params.id, 'Conversation id');
    const result = await supportService.getConversation({
      conversationId,
      user: req.user ?? null,
      guestToken: readGuestToken(req),
    });
    res.status(200).json({ data: result });
  });

  // Send a message in a conversation
  router.post(
    '/conversations/:id/messages',
    optionalAuthenticate,
    validateBody(sendMessageSchema),
    async (req, res) => {
      const conversationId = parseId(req.params.id, 'Conversation id');
      const message = await supportService.sendMessage({
        conversationId,
        user: req.user ?? null,
        guestToken: readGuestToken(req),
        body: req.body.body,
      });
      res.status(201).json({ data: { message } });
    },
  );

  // Close a conversation
  router.patch('/conversations/:id/close', optionalAuthenticate, async (req, res) => {
    const conversationId = parseId(req.params.id, 'Conversation id');
    const conversation = await supportService.closeConversation({
      conversationId,
      user: req.user ?? null,
      guestToken: readGuestToken(req),
    });
    res.status(200).json({ data: { conversation } });
  });

  // Real-time Server-Sent Events stream for a conversation
  router.get('/conversations/:id/stream', optionalAuthenticate, async (req, res) => {
    const conversationId = parseId(req.params.id, 'Conversation id');
    await supportService.getConversation({
      conversationId,
      user: req.user ?? null,
      guestToken: readGuestToken(req),
    });

    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.flushHeaders?.();
    res.write('event: connected\ndata: {}\n\n');

    const unsubscribe = supportHub.subscribeConversation(conversationId, ({ event, data }) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    });
    req.on('close', unsubscribe);
  });

  // --- Support Agent Queue ---------------------------------------------------

  router.get('/agent/queue', ...agentOnly, async (req, res) => {
    const queue = await supportService.listAgentQueue({ agentId: req.user.id });
    res.status(200).json({ data: queue });
  });

  router.get('/agent/stream', ...agentOnly, (req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.flushHeaders?.();
    res.write('event: connected\ndata: {}\n\n');

    const unsubscribe = supportHub.subscribeQueue(({ event, data }) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    });
    req.on('close', unsubscribe);
  });

  router.patch('/agent/conversations/:id/claim', ...agentOnly, async (req, res) => {
    const conversationId = parseId(req.params.id, 'Conversation id');
    const result = await supportService.claimConversation({
      conversationId,
      agentId: req.user.id,
    });
    res.status(200).json({ data: result });
  });

  router.get('/agent/conversations/:id/context', ...agentOnly, async (req, res) => {
    const conversationId = parseId(req.params.id, 'Conversation id');
    const result = await supportService.getCustomerContext({ conversationId });
    res.status(200).json({ data: result });
  });

  return router;
}

module.exports = { createSupportRouter };