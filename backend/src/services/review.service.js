const { AppError } = require('../utils/AppError');

function createReviewService({ reviewRepository }) {
  return {
    async submitReview(userId, { orderItemId, rating, comment }) {
      const orderItem = await reviewRepository.findOrderItemForReview(orderItemId);
      if (!orderItem) {
        throw new AppError(404, 'Order item not found');
      }
      if (orderItem.order.userId !== userId) {
        throw new AppError(403, 'You can only review your own purchases');
      }
      // A card can be reviewed once ITS shipment is delivered (Sprint 4 Review, Berat). Cards of
      // an order placed before shipments existed have none, so the order's status is used.
      const deliveryStatus = orderItem.shipment?.status ?? orderItem.order.status;
      if (deliveryStatus !== 'delivered') {
        throw new AppError(403, 'Products must be delivered before you can rate or comment');
      }
      if (orderItem.review) {
        throw new AppError(409, 'You have already reviewed this purchased item');
      }

      const normalizedComment = comment && comment.trim() !== '' ? comment.trim() : null;
      const commentStatus = normalizedComment ? 'pending' : null;

      return reviewRepository.create({
        orderItemId,
        userId,
        productId: orderItem.productId,
        rating,
        comment: normalizedComment,
        commentStatus,
      });
    },

    // #76: a customer who sent only a rating can add the comment later, once. The comment then
    // waits for product manager approval; the rating is not changed.
    async addComment(userId, reviewId, { comment }) {
      const review = await reviewRepository.findById(reviewId);
      if (!review) {
        throw new AppError(404, 'Review not found');
      }
      if (review.userId !== userId) {
        throw new AppError(403, 'You can only comment on your own review');
      }
      if (review.comment !== null && review.comment !== undefined) {
        throw new AppError(409, 'This review already has a comment');
      }
      // The repository only writes when the comment is still empty, so two requests at the same
      // time cannot both add one.
      const updated = await reviewRepository.addComment(reviewId, comment.trim());
      if (!updated) {
        throw new AppError(409, 'This review already has a comment');
      }
      return updated;
    },

    async getProductReviews(productId) {
      const allReviews = await reviewRepository.listByProduct(productId);
      const ratingCount = allReviews.length;
      const averageRating =
        ratingCount === 0
          ? 0
          : Number((allReviews.reduce((sum, r) => sum + r.rating, 0) / ratingCount).toFixed(2));

      // Requirement 5: Ratings apply immediately; comments show only after PM approval.
      const comments = allReviews
        .filter((r) => r.comment !== null && r.commentStatus === 'approved')
        .map((r) => ({
          id: r.id,
          userId: r.userId,
          authorName: r.user?.name ?? null,
          rating: r.rating,
          comment: r.comment,
          createdAt: r.createdAt,
        }));

      return { productId, ratingCount, averageRating, comments };
    },

    async listPendingComments() {
      return reviewRepository.listPendingComments();
    },

    async moderateComment(reviewId, managerId, { decision }) {
      const review = await reviewRepository.findById(reviewId);
      if (!review) {
        throw new AppError(404, 'Review not found');
      }
      if (!review.comment) {
        throw new AppError(400, 'This review has no comment to moderate');
      }
      return reviewRepository.moderateComment(reviewId, {
        commentStatus: decision,
        moderatedBy: managerId,
      });
    },
  };
}

module.exports = { createReviewService };