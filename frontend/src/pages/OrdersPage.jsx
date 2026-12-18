import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { money } from '../state/cart.js';
import { loadCatalog, useCatalog } from '../state/catalog.js';
import { filterOrders, formatDate, sortOrders, statusLabels, stepIndex, steps } from '../state/orders.js';
import { fromServerOrder, groupOrderItems } from '../state/orders-api.js';
import { EmptyState, Loading, RequestError } from '../components/RequestState.jsx';
import { OrderInvoice } from '../components/OrderInvoice.jsx';
import { ReturnRequestForm } from '../components/ReturnRequestForm.jsx';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';

const statusFilters = ['all', 'processing', 'in_transit', 'delivered', 'cancelled'];

function OrderItems({ order, catalogById }) {
  return <div className="order-shipments">
    {groupOrderItems(order, catalogById).map(group => {
      const shipment = group.shipmentId == null ? '' : `Shipment #${group.shipmentId}`;
      const title = group.distributor ?? (group.currentDistributor && `Current distributor: ${group.currentDistributor}`)
        ?? (shipment || 'Distributor unavailable');
      const headingId = `order-${order.id}-item-group-${group.items[0].id}`;
      const status = order.status === 'cancelled' ? 'cancelled' : group.status;
      return <section key={group.key} className="order-shipment" aria-labelledby={headingId}>
        <div className="order-shipment-top">
          <div>
            <h3 id={headingId}>{title}</h3>
            {shipment && shipment !== title && <p className="field-help">{shipment}</p>}
          </div>
          {shipment && (statusLabels[status]
            ? <span className={`status ${status}`}>{statusLabels[status]}</span>
            : <span className="field-help">Shipment status unavailable</span>)}
        </div>
        <ul className="order-items">
          {group.items.map(item => <li key={item.id}>
            <span>{item.name} × {item.quantity}</span><span>{money(item.price * item.quantity)}</span>
          </li>)}
        </ul>
      </section>;
    })}
  </div>;
}

function OrderCard({ order, catalogById, isNew, cancelling, cancelError, onCancel, invoice, invoicesReady }) {
  const current = stepIndex(order.status);
  return <article className={isNew ? 'order-card new-order' : 'order-card'} aria-labelledby={`order-${order.id}`}>
    <div className="order-top">
      <div>
        <h2 id={`order-${order.id}`}>Order #{order.id}</h2>
        <p className="order-date">Placed on {formatDate(order.date)}{isNew && ' · Just placed'}</p>
      </div>
      <span className={`status ${order.status}`}>{statusLabels[order.status]}</span>
    </div>
    {order.status === 'cancelled'
      ? <p className="cancelled-note">This order was cancelled.</p>
      : <ol className="order-steps" aria-label={`Order #${order.id} progress`}>
        {steps.map((step, index) => <li key={step} className={index <= current ? 'done' : ''} aria-current={index === current ? 'step' : undefined}>
          {statusLabels[step]}
        </li>)}
      </ol>}
    <OrderItems order={order} catalogById={catalogById} />
    <div className="order-bottom">
      <span>Deliver to {order.address}</span>
      <strong>{money(order.total)}</strong>
    </div>
    {invoicesReady && <OrderInvoice key={invoice?.id} invoice={invoice} />}
    {/* an order can only be cancelled while it is still processing (Req. 14) */}
    {order.status === 'processing' && <div className="order-actions">
      <button className="secondary" type="button" disabled={cancelling} onClick={() => onCancel(order)} aria-label={`Cancel order #${order.id}`}>
        {cancelling ? 'Cancelling...' : 'Cancel order'}
      </button>
    </div>}
    {cancelError && <p className="account-error" role="alert">{cancelError}</p>}
    {order.status === 'delivered' && <ReturnRequestForm order={order} />}
  </article>;
}

export function OrdersPage() {
  const { user, authStatus, authorizedRequest, retrySession, setMessage } = useShop();
  const { cards } = useCatalog();
  const catalogById = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards]);
  const location = useLocation();
  const [status, setStatus] = useState('all');
  const [resource, setResource] = useState({ status: 'loading', userId: null, orders: [] });
  const [reload, setReload] = useState(0);
  const invoiceOwner = authStatus === 'ready' && user?.role === 'customer' ? user.id : null;
  const [invoiceResource, setInvoiceResource] = useState(null);
  const [invoiceReload, setInvoiceReload] = useState(0);
  // id of the order that is being cancelled right now
  const [cancelling, setCancelling] = useState(null);
  const [cancelError, setCancelError] = useState({ orderId: null, message: '' });
  useEffect(() => {
    if (!user || authStatus !== 'ready') return;
    const controller = new AbortController();
    const userId = user.id;
    setResource({ status: 'loading', userId, orders: [] });
    authorizedRequest('/orders', { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResource({ status: 'ready', userId, orders: data.orders.map(fromServerOrder) }); })
      .catch(error => { if (!controller.signal.aborted) setResource({ status: 'error', userId, orders: [], error: error.message }); });
    return () => controller.abort();
  }, [user?.id, authStatus, authorizedRequest, reload]);

  useEffect(() => {
    if (invoiceOwner == null) return;
    const controller = new AbortController();
    authorizedRequest('/invoices/mine', { signal: controller.signal }).then(({ invoices }) => {
      if (!controller.signal.aborted) setInvoiceResource({ owner: invoiceOwner, attempt: invoiceReload,
        byOrder: new Map(invoices.map(invoice => [String(invoice.orderId), invoice])) });
    }).catch(error => {
      if (!controller.signal.aborted) setInvoiceResource({ owner: invoiceOwner, attempt: invoiceReload, error: error.message });
    });
    return () => controller.abort();
  }, [invoiceOwner, invoiceReload, authorizedRequest]);
  // the checkout page sends the new order id so we can mark it
  const newOrderId = location.state?.newOrderId;

  async function cancelOrder(order) {
    if (!window.confirm(`Cancel order #${order.id}? The cards will go back to the shop.`)) return;
    setCancelling(order.id);
    setCancelError({ orderId: null, message: '' });
    try {
      await authorizedRequest(`/orders/${order.id}/cancel`, { method: 'PUT' });
      // the answer has no items, so only change the status of the order we already show
      setResource(current => ({
        ...current,
        orders: current.orders.map(item => (item.id === order.id ? { ...item, status: 'cancelled' } : item)),
      }));
      setMessage(`Order #${order.id} was cancelled.`);
      // the stock went back up, so refresh the shop
      loadCatalog();
    } catch (error) {
      setCancelError({ orderId: order.id, message: error.message });
      // 409 means the order already moved on (for example it was shipped), so load the real status
      if (error.status === 409) setReload(value => value + 1);
    } finally {
      setCancelling(null);
    }
  }

  const myOrders = user && resource.userId === user.id ? sortOrders(resource.orders) : [];
  const shown = filterOrders(myOrders, status);
  const invoices = invoiceResource?.owner === invoiceOwner && invoiceResource.attempt === invoiceReload ? invoiceResource : null;
  const refreshInvoices = () => setInvoiceReload(value => value + 1);

  let list;
  if (authStatus === 'loading') {
    list = <Loading>Checking your account...</Loading>;
  } else if (authStatus === 'error') {
    list = <RequestError message="Your account could not be checked." onRetry={retrySession} />;
  } else if (!user) {
    list = <EmptyState title="Sign in to see your orders" description="Your order history is kept with your account.">
      <Link className="add" to="/sign-in" state={{ from: '/orders' }}>Sign in</Link>
    </EmptyState>;
  } else if (resource.userId !== user.id || resource.status === 'loading') {
    list = <Loading>Loading your orders...</Loading>;
  } else if (resource.status === 'error') {
    list = <RequestError message={`Your orders could not be loaded. ${resource.error}`} onRetry={() => setReload(value => value + 1)} />;
  } else if (myOrders.length === 0) {
    list = <EmptyState title="No orders yet" description="Orders you place at checkout will show up here.">
      <Link className="secondary" to="/">Browse cards</Link>
    </EmptyState>;
  } else if (shown.length === 0) {
    list = <EmptyState title={`No ${statusLabels[status].toLowerCase()} orders`} description="Try another status.">
      <button className="secondary" type="button" onClick={() => setStatus('all')}>Show all orders</button>
    </EmptyState>;
  } else {
    const missingPdf = invoices?.byOrder && shown.some(order => {
      const invoice = invoices.byOrder.get(String(order.id));
      return !invoice?.pdfUrl && (invoice || order.status !== 'cancelled');
    });
    list = <>
      {invoiceOwner != null && !invoices && <Loading>Loading your invoices...</Loading>}
      {invoices?.error && <RequestError message={`Your invoices could not be loaded. ${invoices.error}`} onRetry={refreshInvoices} />}
      {missingPdf && <div className="invoice-tools"><button className="secondary" type="button" onClick={refreshInvoices}>Refresh invoices</button></div>}
      <div className="order-list">
        {shown.map(order => <OrderCard key={`${user.id}:${order.id}`} order={order} catalogById={catalogById} isNew={order.id === newOrderId}
          cancelling={cancelling === order.id} onCancel={cancelOrder}
          invoice={invoices?.byOrder?.get(String(order.id))} invoicesReady={Boolean(invoices?.byOrder)}
          cancelError={cancelError.orderId === order.id ? cancelError.message : ''} />)}
      </div>
    </>;
  }

  return <section className="page" aria-labelledby="orders-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div><h1 id="orders-title">My orders</h1><p>Track your orders from processing to delivery.</p></div>
    </div>
    {myOrders.length > 0 && <div className="page-tools">
      <div className="filters" role="group" aria-label="Order status">
        {statusFilters.map(value => <button type="button" key={value} aria-pressed={status === value} onClick={() => setStatus(value)}>
          {value === 'all' ? 'All' : statusLabels[value]}
        </button>)}
      </div>
    </div>}
    {myOrders.length > 0 && <p className="result-count" role="status">{shown.length} {shown.length === 1 ? 'order' : 'orders'}</p>}
    {list}
  </section>;
}
