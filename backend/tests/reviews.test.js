const request = require('supertest');
const { createTestApp } = require('./helpers/testApp');

describe('Reviews & Moderation API (Req #5 & #12)', () => {
  function setupWithOrders() {
    const ctx = createTestApp();
    ctx.reviewRepository.orderItems.push(
      { id: 1, productId: 42, order: { userId: 1, status: 'delivered' } },
      { id: 2, productId: 42, order: { userId: 2, status: 'in_transit' } },
      { id: 3, productId: 42, order: { userId: 3, status: 'processing' } },
      { id: 4, productId: 42, order: { userId: 4, status: 'delivered' } },
    );
    return ctx;
  }

  test('rejects review when user is not logged in', async () => {
    const { app } = setupWithOrders();
    const res = await request(app).post('/api/reviews').send({ orderItemId: 1, rating: 5 });
    expect(res.status).toBe(401);
  });

  test('rejects review if order is processing or in_transit (Req #5)', async () => {
    const { app, bearerFor } = setupWithOrders();
    const inTransit = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 2))
      .send({ orderItemId: 2, rating: 5, comment: 'Nice card' });
    const processing = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 3))
      .send({ orderItemId: 3, rating: 4 });

    expect(inTransit.status).toBe(403);
    expect(processing.status).toBe(403);
  });

  test('rejects reviewing another user’s delivered order item', async () => {
    const { app, bearerFor } = setupWithOrders();
    const res = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 99))
      .send({ orderItemId: 1, rating: 5 });
    expect(res.status).toBe(403);
  });

  test('rejects rating outside 1..5', async () => {
    const { app, bearerFor } = setupWithOrders();
    const res = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 1))
      .send({ orderItemId: 1, rating: 6 });
    expect(res.status).toBe(400);
  });

  test('prevents duplicate review for the same order item', async () => {
    const { app, bearerFor } = setupWithOrders();
    await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 1))
      .send({ orderItemId: 1, rating: 5 });
    const second = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 1))
      .send({ orderItemId: 1, rating: 4 });
    expect(second.status).toBe(409);
  });

  test('publishes rating immediately while keeping comment pending (Req #5)', async () => {
    const { app, bearerFor } = setupWithOrders();
    const postRes = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 1))
      .send({ orderItemId: 1, rating: 4, comment: 'Clean holo surface!' });

    expect(postRes.status).toBe(201);
    expect(postRes.body.data.review.commentStatus).toBe('pending');

    const getRes = await request(app).get('/api/reviews/product/42');
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.ratingCount).toBe(1);
    expect(getRes.body.data.averageRating).toBe(4);
    expect(getRes.body.data.comments).toEqual([]);
  });

  test('shows comment publicly only after product_manager approves it (Req #5 & #12)', async () => {
    const { app, bearerFor } = setupWithOrders();
    const postRes = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 1))
      .send({ orderItemId: 1, rating: 5, comment: 'Fast shipping!' });

    const reviewId = postRes.body.data.review.id;
    const modRes = await request(app)
      .patch(`/api/reviews/${reviewId}/moderate`)
      .set('Authorization', bearerFor('product_manager', 50))
      .send({ decision: 'approved' });

    expect(modRes.status).toBe(200);
    expect(modRes.body.data.review.commentStatus).toBe('approved');

    const getRes = await request(app).get('/api/reviews/product/42');
    expect(getRes.body.data.comments).toHaveLength(1);
    expect(getRes.body.data.comments[0].comment).toBe('Fast shipping!');
  });

  test('keeps rating in average when product_manager rejects comment', async () => {
    const { app, bearerFor } = setupWithOrders();
    const postRes = await request(app)
      .post('/api/reviews')
      .set('Authorization', bearerFor('customer', 1))
      .send({ orderItemId: 1, rating: 2, comment: 'Inappropriate text' });

    const reviewId = postRes.body.data.review.id;
    await request(app)
      .patch(`/api/reviews/${reviewId}/moderate`)
      .set('Authorization', bearerFor('product_manager', 50))
      .send({ decision: 'rejected' });

    const getRes = await request(app).get('/api/reviews/product/42');
    expect(getRes.body.data.ratingCount).toBe(1);
    expect(getRes.body.data.averageRating).toBe(2);
    expect(getRes.body.data.comments).toEqual([]);
  });

  test('blocks non-product_manager roles from pending queue and moderation', async () => {
    const { app, bearerFor } = setupWithOrders();
    const queueRes = await request(app)
      .get('/api/reviews/moderation/pending')
      .set('Authorization', bearerFor('sales_manager', 20));
    expect(queueRes.status).toBe(403);

    const modRes = await request(app)
      .patch('/api/reviews/1/moderate')
      .set('Authorization', bearerFor('customer', 1))
      .send({ decision: 'approved' });
    expect(modRes.status).toBe(403);
  });

  describe('adding a comment later to a rating-only review (#76)', () => {
    async function rateOnly(app, bearerFor, rating = 3) {
      const res = await request(app)
        .post('/api/reviews')
        .set('Authorization', bearerFor('customer', 1))
        .send({ orderItemId: 1, rating });
      expect(res.status).toBe(201);
      expect(res.body.data.review.commentStatus).toBeNull();
      return res.body.data.review.id;
    }

    test('adds the comment as pending and keeps the rating', async () => {
      const { app, bearerFor } = setupWithOrders();
      const reviewId = await rateOnly(app, bearerFor, 3);

      const res = await request(app)
        .patch(`/api/reviews/${reviewId}/comment`)
        .set('Authorization', bearerFor('customer', 1))
        .send({ comment: '  Corners are sharp  ' });

      expect(res.status).toBe(200);
      expect(res.body.data.review).toMatchObject({
        id: reviewId,
        rating: 3,
        comment: 'Corners are sharp',
        commentStatus: 'pending',
      });

      const publicRes = await request(app).get('/api/reviews/product/42');
      expect(publicRes.body.data.ratingCount).toBe(1);
      expect(publicRes.body.data.averageRating).toBe(3);
      expect(publicRes.body.data.comments).toEqual([]);

      const queue = await request(app)
        .get('/api/reviews/moderation/pending')
        .set('Authorization', bearerFor('product_manager', 50));
      expect(queue.body.data.reviews.map((r) => r.id)).toEqual([reviewId]);
    });

    test('the later comment appears after product manager approval', async () => {
      const { app, bearerFor } = setupWithOrders();
      const reviewId = await rateOnly(app, bearerFor, 5);
      await request(app)
        .patch(`/api/reviews/${reviewId}/comment`)
        .set('Authorization', bearerFor('customer', 1))
        .send({ comment: 'Added later' });
      await request(app)
        .patch(`/api/reviews/${reviewId}/moderate`)
        .set('Authorization', bearerFor('product_manager', 50))
        .send({ decision: 'approved' });

      const publicRes = await request(app).get('/api/reviews/product/42');
      expect(publicRes.body.data.comments.map((c) => c.comment)).toEqual(['Added later']);
    });

    test('a review can get only one comment', async () => {
      const { app, bearerFor } = setupWithOrders();
      const withComment = await request(app)
        .post('/api/reviews')
        .set('Authorization', bearerFor('customer', 1))
        .send({ orderItemId: 1, rating: 4, comment: 'First' });

      const res = await request(app)
        .patch(`/api/reviews/${withComment.body.data.review.id}/comment`)
        .set('Authorization', bearerFor('customer', 1))
        .send({ comment: 'Second' });
      expect(res.status).toBe(409);
    });

    test("another customer cannot comment on someone else's review", async () => {
      const { app, bearerFor } = setupWithOrders();
      const reviewId = await rateOnly(app, bearerFor);
      const res = await request(app)
        .patch(`/api/reviews/${reviewId}/comment`)
        .set('Authorization', bearerFor('customer', 4))
        .send({ comment: 'Not mine' });
      expect(res.status).toBe(403);
    });

    test('rejects an empty comment, an unknown review and non-customers', async () => {
      const { app, bearerFor } = setupWithOrders();
      const reviewId = await rateOnly(app, bearerFor);

      const empty = await request(app)
        .patch(`/api/reviews/${reviewId}/comment`)
        .set('Authorization', bearerFor('customer', 1))
        .send({ comment: '   ' });
      expect(empty.status).toBe(400);

      const unknown = await request(app)
        .patch('/api/reviews/999/comment')
        .set('Authorization', bearerFor('customer', 1))
        .send({ comment: 'Hello' });
      expect(unknown.status).toBe(404);

      const manager = await request(app)
        .patch(`/api/reviews/${reviewId}/comment`)
        .set('Authorization', bearerFor('product_manager', 50))
        .send({ comment: 'Hello' });
      expect(manager.status).toBe(403);

      const guest = await request(app).patch(`/api/reviews/${reviewId}/comment`).send({ comment: 'Hello' });
      expect(guest.status).toBe(401);
    });
  });
});