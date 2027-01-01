import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { money } from '../state/cart.js';
import { toCents } from '../state/inventory.js';
import { formatDate, statusLabels } from '../state/orders.js';
import { AccessRequired } from '../components/AccessRequired.jsx';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';

// cancelled orders and shipments are never in the delivery list
const statusFilters = ['all', 'processing', 'in_transit', 'delivered'];

// a shipment only moves one step forward, this is the button for the next step
const nextStep = {
  processing: { status: 'in_transit', label: 'Mark in transit' },
  in_transit: { status: 'delivered', label: 'Mark delivered' },
};

// Product manager screen with every shipment that has to be sent (Req. 12).
// An order is split into shipments, one per distributor, and each shipment moves on its own.
export function DeliveriesPage() {
  const { user, authStatus, authorizedRequest } = useShop();
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [resource, setResource] = useState({ status: 'loading', shipments: [], totalPages: 1 });
  const [reload, setReload] = useState(0);
  // true while a shipment is saved and the list is loaded again, the buttons wait for that
  const [updating, setUpdating] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const isManager = user?.role === 'product_manager';

  useEffect(() => {
    if (!isManager || authStatus !== 'ready') return;
    const controller = new AbortController();
    const query = status === 'all' ? `?page=${page}` : `?status=${status}&page=${page}`;
    // when the same page is loaded again the old rows stay on the screen until the new ones are here, so nothing blinks
    setResource(current => (current.status === 'ready' && current.query === query ? current : { status: 'loading', shipments: [], totalPages: 1 }));
    authorizedRequest(`/shipments${query}`, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        const { totalPages } = data.pagination;
        // the last shipment of the last page left the list, so that page does not exist any more
        if (page > 1 && page > totalPages) setPage(Math.max(1, totalPages));
        else setResource({ status: 'ready', query, shipments: data.shipments, totalPages });
        setUpdating(false);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setResource({ status: 'error', shipments: [], totalPages: 1, error: err.message });
        setUpdating(false);
      });
    return () => controller.abort();
  }, [isManager, user?.id, authStatus, authorizedRequest, status, page, reload]);

  function changeFilter(value) {
    setStatus(value);
    setPage(1);
  }

  async function moveForward(shipment) {
    const next = nextStep[shipment.status];
    setUpdating(true);
    setMessage('');
    setError('');
    try {
      const data = await authorizedRequest(`/shipments/${shipment.shipmentId}/status`, { method: 'PATCH', body: { status: next.status } });
      // only this shipment changes, the other distributors of the same order stay where they are
      setResource(current => ({
        ...current,
        shipments: current.shipments.map(row => (row.shipmentId === shipment.shipmentId ? data.shipment : row)),
      }));
      setMessage(`Shipment #${shipment.shipmentId} (order #${shipment.orderId}) is now ${statusLabels[data.shipment.status].toLowerCase()}.`);
      // With a filter the shipment leaves the list and the ones after it move up one place.
      // So the page is loaded again, otherwise "Next" would skip the first shipment of the next page.
      setReload(value => value + 1);
    } catch (err) {
      setError(`Shipment #${shipment.shipmentId}: ${err.message}`);
      // 409 means the shipment or its order was changed by someone else (for example cancelled), so load the list again
      if (err.status === 409) setReload(value => value + 1);
      else setUpdating(false);
    }
  }

  if (authStatus === 'loading') return <Loading>Checking staff access...</Loading>;
  if (!isManager) return <AccessRequired role="Product manager" />;

  let list;
  if (resource.status === 'loading') {
    list = <Loading>Loading shipments...</Loading>;
  } else if (resource.status === 'error') {
    list = <RequestError message={`Shipments could not be loaded. ${resource.error}`} onRetry={() => setReload(value => value + 1)} />;
  } else if (resource.shipments.length === 0) {
    list = <div className="empty">
      <h2>{status === 'all' ? 'No shipments yet' : `No shipments are ${statusLabels[status].toLowerCase()}`}</h2>
      <p>Orders that customers place will show up here.</p>
    </div>;
  } else {
    list = <div className="table-wrap">
      <table className="data-table">
        <thead><tr>
          <th scope="col">Shipment ID</th><th scope="col">Order</th><th scope="col">Customer</th><th scope="col">Distributor</th>
          <th scope="col">Cards</th><th scope="col" className="number">Total</th><th scope="col">Address</th>
          <th scope="col">Status</th><th scope="col">Completed</th><th scope="col">Actions</th>
        </tr></thead>
        <tbody>
          {/* Req. 12 lists these fields: delivery ID, customer ID, product ID, quantity, total price, address, completed.
              The delivery ID and the product ID are under every card of the shipment. */}
          {resource.shipments.map(shipment => {
            const next = nextStep[shipment.status];
            return <tr key={shipment.shipmentId}>
              <th scope="row">{shipment.shipmentId}</th>
              <td>#{shipment.orderId}<small className="id-note">{formatDate(shipment.orderedAt)}</small></td>
              <td className="name-cell">{shipment.customerName}<small className="id-note">ID {shipment.customerId}</small></td>
              <td className="name-cell">{shipment.distributor.name}</td>
              <td><ul className="shipment-cards">
                {shipment.items.map(item => <li key={item.deliveryId}>
                  {item.productName} × {item.quantity}
                  <small className="id-note">Product ID {item.productId} · Delivery ID {item.deliveryId}</small>
                </li>)}
              </ul></td>
              <td className="number">{money(toCents(shipment.totalPrice))}</td>
              <td className="address-cell">{shipment.deliveryAddress}</td>
              <td><span className={`status ${shipment.status}`}>{statusLabels[shipment.status]}</span></td>
              <td>{shipment.completed ? 'Yes' : 'No'}</td>
              <td>{next && <button className="small-button" type="button" disabled={updating}
                onClick={() => moveForward(shipment)}
                aria-label={`${next.label}: shipment #${shipment.shipmentId}, order #${shipment.orderId}, ${shipment.distributor.name}`}>
                {next.label}
              </button>}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>;
  }

  return <section className="page" aria-labelledby="deliveries-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div>
        <h1 id="deliveries-title">Delivery list</h1>
        <p>Every shipment that has to be sent, oldest order first. An order has one shipment per distributor and each shipment moves on its own.</p>
      </div>
    </div>
    <div className="page-tools">
      <div className="filters" role="group" aria-label="Shipment status">
        {statusFilters.map(value => <button type="button" key={value} aria-pressed={status === value} disabled={updating} onClick={() => changeFilter(value)}>
          {value === 'all' ? 'All' : statusLabels[value]}
        </button>)}
      </div>
    </div>
    <p className="save-message" role="status">{message}</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {list}
    {resource.status === 'ready' && resource.totalPages > 1 && <div className="pager">
      <button className="secondary" type="button" disabled={updating || page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {resource.totalPages}</span>
      <button className="secondary" type="button" disabled={updating || page >= resource.totalPages} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </section>;
}
