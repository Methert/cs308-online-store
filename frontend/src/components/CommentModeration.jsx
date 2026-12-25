import { useEffect, useState } from 'react';
import { useShop } from '../state/ShopContext.jsx';
import { Loading, RequestError } from './RequestState.jsx';

export function CommentModeration({ onNotify, onError }) {
  const { authorizedRequest } = useShop();
  const [reviews, setReviews] = useState([]);
  const [status, setStatus] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    setLoadError('');
    authorizedRequest('/reviews/moderation/pending', { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setReviews(Array.isArray(data.reviews) ? data.reviews : []);
        setStatus('ready');
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err.message);
          setStatus('error');
        }
      });
    return () => controller.abort();
  }, [authorizedRequest, reload]);

  async function handleModerate(review, decision) {
    setBusyId(review.id);
    onError?.('');
    try {
      await authorizedRequest(`/reviews/${review.id}/moderate`, {
        method: 'PATCH',
        body: { decision },
      });
      setReviews((current) => current.filter((item) => item.id !== review.id));
      onNotify?.(
        decision === 'approved'
          ? `Approved comment for ${review.product?.name ?? `Card #${review.productId}`}.`
          : `Rejected comment for ${review.product?.name ?? `Card #${review.productId}`}.`,
      );
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusyId(null);
    }
  }

  if (status === 'loading') return <Loading>Loading pending comments...</Loading>;
  if (status === 'error') {
    return (
      <RequestError
        message={`Pending comments could not be loaded. ${loadError}`}
        onRetry={() => setReload((v) => v + 1)}
      />
    );
  }

  return (
    <>
      <div className="toolbar">
        <h2>Pending comments</h2>
      </div>
      {reviews.length === 0 ? (
        <div className="empty">
          <h2>No pending comments</h2>
          <p>All customer comments have been reviewed.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Card</th>
                <th scope="col">Customer</th>
                <th scope="col" className="number">Rating</th>
                <th scope="col">Comment</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {reviews.map((review) => (
                <tr key={review.id}>
                  <th scope="row">{review.product?.name ?? `Card #${review.productId}`}</th>
                  <td>{review.user?.name ?? `User #${review.userId}`}</td>
                  <td className="number">{review.rating} / 5</td>
                  <td className="message-cell">{review.comment}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        className="small-button"
                        type="button"
                        disabled={busyId === review.id}
                        onClick={() => handleModerate(review, 'approved')}
                        aria-label={`Approve comment ${review.id}`}
                      >
                        Approve
                      </button>
                      <button
                        className="small-button danger"
                        type="button"
                        disabled={busyId === review.id}
                        onClick={() => handleModerate(review, 'rejected')}
                        aria-label={`Reject comment ${review.id}`}
                      >
                        Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}