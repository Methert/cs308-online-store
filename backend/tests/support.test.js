const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');

describe('Real-Time Support Chat API & Agent Queue (Req #13)', () => {
  test('guest can start a chat, receive a guestToken, and send messages', async () => {
    const { app } = createTestApp();
    const start = await request(app)
      .post('/api/support/conversations')
      .send({ guestName: 'Gary', message: 'Where is my order?' });

    expect(start.status).toBe(201);
    expect(start.body.data.guestToken).toBeTruthy();
    const convId = start.body.data.conversation.id;
    const guestToken = start.body.data.guestToken;

    const msg = await request(app)
      .post(`/api/support/conversations/${convId}/messages`)
      .set('x-guest-token', guestToken)
      .send({ body: 'Order #101' });
    expect(msg.status).toBe(201);

    const fetched = await request(app)
      .get(`/api/support/conversations/${convId}`)
      .set('x-guest-token', guestToken);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.conversation.messages).toHaveLength(2);
  });

  test('blocks unauthorized guest or customer from reading another conversation', async () => {
    const { app, bearerFor } = createTestApp();
    const start = await request(app)
      .post('/api/support/conversations')
      .set('Authorization', bearerFor('customer', 5))
      .send({ message: 'Help with Pikachu card' });

    const convId = start.body.data.conversation.id;
    const intruder = await request(app)
      .get(`/api/support/conversations/${convId}`)
      .set('Authorization', bearerFor('customer', 9));
    expect(intruder.status).toBe(403);
  });

  test('support agent views waiting queue, claims chat, sees customer context, and replies', async () => {
    const { app, supportRepository, bearerFor } = createTestApp();
    supportRepository.contexts.set(5, {
      profile: { id: 5, name: 'Ash Ketchum', email: 'ash@pokeshop.test', homeAddress: 'Pallet Town' },
      cart: [{ productId: 173, quantity: 1 }],
      orders: [{ id: 12, status: 'in_transit', totalPrice: '22.50' }],
    });

    const start = await request(app)
      .post('/api/support/conversations')
      .set('Authorization', bearerFor('customer', 5))
      .send({ message: 'When will my card arrive?' });
    const convId = start.body.data.conversation.id;

    const queueRes = await request(app)
      .get('/api/support/agent/queue')
      .set('Authorization', bearerFor('support_agent', 20));
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.data.waiting).toHaveLength(1);

    const claimRes = await request(app)
      .patch(`/api/support/agent/conversations/${convId}/claim`)
      .set('Authorization', bearerFor('support_agent', 20));
    expect(claimRes.status).toBe(200);
    expect(claimRes.body.data.conversation.status).toBe('active');
    expect(claimRes.body.data.customerContext.orders[0].status).toBe('in_transit');

    const replyRes = await request(app)
      .post(`/api/support/conversations/${convId}/messages`)
      .set('Authorization', bearerFor('support_agent', 20))
      .send({ body: 'It is in transit and arrives tomorrow!' });
    expect(replyRes.status).toBe(201);
    expect(replyRes.body.data.message.senderType).toBe('agent');
  });

  test('prevents a second agent from claiming an already-active conversation', async () => {
    const { app, bearerFor } = createTestApp();
    const start = await request(app)
      .post('/api/support/conversations')
      .send({ guestName: 'Misty', message: 'Hello' });
    const convId = start.body.data.conversation.id;

    await request(app)
      .patch(`/api/support/agent/conversations/${convId}/claim`)
      .set('Authorization', bearerFor('support_agent', 20));

    const secondClaim = await request(app)
      .patch(`/api/support/agent/conversations/${convId}/claim`)
      .set('Authorization', bearerFor('support_agent', 21));
    expect(secondClaim.status).toBe(409);
  });

  test('blocks non-support-agent roles from agent queue and claim endpoints', async () => {
    const { app, bearerFor } = createTestApp();
    const queueRes = await request(app)
      .get('/api/support/agent/queue')
      .set('Authorization', bearerFor('customer', 1));
    expect(queueRes.status).toBe(403);

    const pmRes = await request(app)
      .patch('/api/support/agent/conversations/1/claim')
      .set('Authorization', bearerFor('product_manager', 2));
    expect(pmRes.status).toBe(403);
  });

  test('closing a conversation blocks further messages', async () => {
    const { app, bearerFor } = createTestApp();
    const start = await request(app)
      .post('/api/support/conversations')
      .set('Authorization', bearerFor('customer', 5))
      .send({ message: 'Thanks!' });
    const convId = start.body.data.conversation.id;

    const closeRes = await request(app)
      .patch(`/api/support/conversations/${convId}/close`)
      .set('Authorization', bearerFor('customer', 5));
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.data.conversation.status).toBe('closed');

    const msgAfterClose = await request(app)
      .post(`/api/support/conversations/${convId}/messages`)
      .set('Authorization', bearerFor('customer', 5))
      .send({ body: 'One more thing' });
    expect(msgAfterClose.status).toBe(409);
  });

  test('prevents an agent from replying to an unclaimed conversation', async () => {
    const { app, bearerFor } = createTestApp();
    const start = await request(app)
      .post('/api/support/conversations')
      .send({ guestName: 'Brock', message: 'Need help with my order' });
    const convId = start.body.data.conversation.id;

    const replyRes = await request(app)
      .post(`/api/support/conversations/${convId}/messages`)
      .set('Authorization', bearerFor('support_agent', 20))
      .send({ body: 'Looking into it!' });
    expect(replyRes.status).toBe(409);
  });

  test('prevents a second agent from closing a conversation claimed by another agent', async () => {
    const { app, bearerFor } = createTestApp();
    const start = await request(app)
      .post('/api/support/conversations')
      .send({ guestName: 'Misty', message: 'Hello' });
    const convId = start.body.data.conversation.id;

    const claimRes = await request(app)
      .patch(`/api/support/agent/conversations/${convId}/claim`)
      .set('Authorization', bearerFor('support_agent', 20));
    expect(claimRes.status).toBe(200);

    const otherCloseRes = await request(app)
      .patch(`/api/support/conversations/${convId}/close`)
      .set('Authorization', bearerFor('support_agent', 21));
    expect(otherCloseRes.status).toBe(403);
  });
});