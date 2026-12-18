import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { money } from '../state/cart.js';
import { loadCatalog, useCatalog } from '../state/catalog.js';
import { formatDate } from '../state/orders.js';
import { loadReturns, returnStatusLabels, reviewReturn } from '../state/sales-api.js';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';

// the requests that wait for a decision come first
const statusFilters = ['requested', 'approved', 'rejected', 'all'];

function emptyTitle(status) {
  if (status === 'all') return 'No return requests yet';
  if (status === 'requested') return 'No return requests are waiting';
  return `No ${returnStatusLabels[status].toLowerCase()} returns`;
}

// Sales manager screen for the returns customers asked for (Req. 16).
export function ReturnsPage() {
  const { user, authStatus, authorizedRequest } = useShop();
  // the API only sends the product ID of a return, the card name comes from the shop
  const { cards } = useCatalog();
  const [status, setStatus] = useState('requested');
  const [resource, setResource] = useState({ status: 'loading', returns: [] });
  const [reload, setReload] = useState(0);
  // id of the return request that is being decided right now
  const [updating, setUpdating] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const isSalesManager = user?.role === 'sales_manager';

  useEffect(() => {
    if (!isSalesManager || authStatus !== 'ready') return;
    const controller = new AbortController();
    setResource({ status: 'loading', returns: [] });
    loadReturns(authorizedRequest, controller.signal)
      .then(returns => { if (!controller.signal.aborted) setResource({ status: 'ready', returns }); })
      .catch(err => { if (!controller.signal.aborted) setResource({ status: 'error', returns: [], error: err.message }); });
    return () => controller.abort();
  }, [isSalesManager, user?.id, authStatus, authorizedRequest, reload]);

  // a card that was taken off sale is not in the shop any more, then only its ID is known
  function cardName(productId) {
    return cards.find(card => card.id === productId)?.name ?? `Card #${productId}`;
  }

  // approving refunds the price the customer paid and puts the cards back in stock
  async function decide(item, action) {
    const name = cardName(item.productId);
    const question = action === 'approve'
      ? `Approve return #${item.id}? ${item.customerName} gets ${money(item.refund)} back and ${item.quantity} × ${name} goes back into stock. Only do this after the card has arrived.`
      : `Reject return #${item.id} (${item.quantity} × ${name})?`;
    if (!window.confirm(question)) return;
    setUpdating(item.id);
    setMessage('');
    setError('');
    try {
      const newStatus = await reviewReturn(authorizedRequest, item.id, action);
      // the answer has no date, the decision was made just now
      const decidedAt = new Date().toISOString();
      setResource(current => ({
        ...current,
        returns: current.returns.map(row => (row.id === item.id ? { ...row, status: newStatus, decidedAt } : row)),
      }));
      if (newStatus === 'approved') {
        setMessage(`Return #${item.id} was approved. ${money(item.refund)} goes back to ${item.customerName}.`);
        // the stock of the card changed, so load the shop again
        loadCatalog();
      } else {
        setMessage(`Return #${item.id} was rejected.`);
      }
    } catch (err) {
      setError(`Return #${item.id}: ${err.message}`);
      // 409 means the request was already decided (for example in another tab), so load the list again
      if (err.status === 409) setReload(count => count + 1);
    } finally {
      setUpdating(null);
    }
  }

  if (authStatus === 'loading') return <Loading>Checking staff access...</Loading>;
  if (!isSalesManager) return <section className="page empty">
    <h1>Sales manager access required</h1><p>Sign in with a sales manager account to open this page.</p>
    {!user && <Link className="secondary" to="/sign-in" state={{ from: '/returns' }}>Sign in</Link>}
  </section>;

  // the API sends every request (newest first), the filter buttons only choose which ones are shown
  const shown = status === 'all' ? resource.returns : resource.returns.filter(item => item.status === status);

  let list;
  if (resource.status === 'loading') {
    list = <Loading>Loading return requests...</Loading>;
  } else if (resource.status === 'error') {
    list = <RequestError message={`Return requests could not be loaded. ${resource.error}`} onRetry={() => setReload(count => count + 1)} />;
  } else if (shown.length === 0) {
    list = <div className="empty">
      <h2>{emptyTitle(status)}</h2>
      <p>Customers can return delivered cards within 30 days.</p>
    </div>;
  } else {
    list = <div className="table-wrap">
      <table className="data-table">
        <thead><tr>
          <th scope="col">Return</th><th scope="col">Requested on</th><th scope="col">Order</th><th scope="col">Customer</th>
          <th scope="col">Card</th><th scope="col" className="number">Qty</th><th scope="col" className="number">Paid per card</th>
          <th scope="col" className="number">Refund</th><th scope="col">Reason</th><th scope="col">Status</th><th scope="col">Action</th>
        </tr></thead>
        <tbody>
          {shown.map(item => <tr key={item.id}>
            <th scope="row">#{item.id}</th>
            <td>{formatDate(item.requestedAt)}</td>
            <td>#{item.orderId}</td>
            <td>{item.customerName}<small className="id-note">ID {item.customerId}</small></td>
            <td className="name-cell">{cardName(item.productId)}<small className="id-note">ID {item.productId}</small></td>
            <td className="number">{item.quantity}</td>
            <td className="number">{money(item.paidPrice)}</td>
            {/* the small line shows how the refund is made: quantity × the price paid */}
            <td className="number">{money(item.refund)}<small className="id-note">{item.quantity} × {money(item.paidPrice)}</small></td>
            <td className="reason-cell">{item.reason || 'No reason given'}</td>
            <td>
              <span className={`status ${item.status}`}>{returnStatusLabels[item.status]}</span>
              {item.decidedAt && <small className="id-note">on {formatDate(item.decidedAt)}</small>}
            </td>
            <td>{item.status === 'requested' && <div className="row-actions">
              <button className="small-button" type="button" disabled={updating === item.id} onClick={() => decide(item, 'approve')}
                aria-label={`Approve refund: return #${item.id}, ${cardName(item.productId)}`}>Approve</button>
              <button className="small-button danger" type="button" disabled={updating === item.id} onClick={() => decide(item, 'reject')}
                aria-label={`Reject: return #${item.id}, ${cardName(item.productId)}`}>Reject</button>
            </div>}</td>
          </tr>)}
        </tbody>
      </table>
    </div>;
  }

  return <section className="page" aria-labelledby="returns-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div>
        <h1 id="returns-title">Return requests</h1>
        <p>Approve a refund after the returned card has arrived. The refund is the quantity times the price the customer paid per card, with the discount of the order day, so a later price or discount change does not change it. The card goes back into stock.</p>
      </div>
    </div>
    <div className="page-tools">
      <div className="filters" role="group" aria-label="Return status">
        {statusFilters.map(value => <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(value)}>
          {value === 'all' ? 'All' : returnStatusLabels[value]}
        </button>)}
      </div>
    </div>
    <p className="save-message" role="status">{message}</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {list}
  </section>;
}
