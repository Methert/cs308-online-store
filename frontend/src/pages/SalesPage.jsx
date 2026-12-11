import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { DateRangeForm } from '../components/DateRangeForm.jsx';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { fieldErrors } from '../state/api.js';
import { money } from '../state/cart.js';
import { loadCatalog } from '../state/catalog.js';
import { formatDate, statusLabels } from '../state/orders.js';
import { fetchInvoicePdf, isDiscount, lastDays, loadInvoices, loadSaleProducts, MAX_DISCOUNT, saveDiscount } from '../state/sales-api.js';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';

// "1 invoice", "2 invoices"
function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function discountMessage(product, notification) {
  let text = product.discountPercent === 0
    ? `${product.name} has no discount now, customers pay ${money(product.salePrice)}.`
    : `${product.name} now has ${product.discountPercent}% off, customers pay ${money(product.salePrice)}.`;
  // only a new or bigger discount is sent to the customers who have the card on their wish list
  if (notification?.usersNotified > 0) {
    text += ` ${plural(notification.usersNotified, 'wish-list customer')} told, ${plural(notification.emailsSent, 'email')} sent.`;
  }
  return text;
}

// Sales manager screen (Req. 11): discounts on the cards and the invoices of a date range.
export function SalesPage() {
  const { user, authStatus } = useShop();
  const [tab, setTab] = useState('discounts');

  if (authStatus === 'loading') return <Loading>Checking staff access...</Loading>;
  if (user?.role !== 'sales_manager') return <section className="page empty">
    <h1>Sales manager access required</h1><p>Sign in with a sales manager account to open this page.</p>
    {!user && <Link className="secondary" to="/sign-in" state={{ from: '/sales' }}>Sign in</Link>}
  </section>;

  return <section className="page" aria-labelledby="sales-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div>
        <h1 id="sales-title">Discounts & invoices</h1>
        <p>Put cards on discount and look up the invoices of any days.</p>
      </div>
    </div>
    <div className="filters tabs" role="group" aria-label="Sales section">
      <button type="button" aria-pressed={tab === 'discounts'} onClick={() => setTab('discounts')}>Discounts</button>
      <button type="button" aria-pressed={tab === 'invoices'} onClick={() => setTab('invoices')}>Invoices</button>
    </div>
    {tab === 'discounts' ? <DiscountTab /> : <InvoiceTab />}
  </section>;
}

function DiscountTab() {
  const { authorizedRequest } = useShop();
  const [products, setProducts] = useState([]);
  const [resource, setResource] = useState({ status: 'loading', error: '' });
  const [reload, setReload] = useState(0);
  // discount inputs that were changed but not saved yet, by product id
  const [drafts, setDrafts] = useState({});
  // id of the product that is being saved right now
  const [saving, setSaving] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setResource({ status: 'loading', error: '' });
    loadSaleProducts(authorizedRequest, controller.signal)
      .then(list => {
        if (controller.signal.aborted) return;
        setProducts(list);
        setResource({ status: 'ready', error: '' });
      })
      .catch(err => { if (!controller.signal.aborted) setResource({ status: 'error', error: err.message }); });
    return () => controller.abort();
  }, [authorizedRequest, reload]);

  async function save(event, product) {
    event.preventDefault();
    const value = drafts[product.id] ?? String(product.discountPercent);
    if (!isDiscount(value)) {
      setError(`${product.name}: The discount must be a whole number from 0 to ${MAX_DISCOUNT}.`);
      setMessage('');
      return;
    }
    setSaving(product.id);
    try {
      const { product: saved, notification } = await saveDiscount(authorizedRequest, product.id, Number(value));
      setProducts(current => current.map(item => (item.id === saved.id ? saved : item)));
      setDrafts(current => {
        const next = { ...current };
        delete next[product.id];
        return next;
      });
      setError('');
      setMessage(discountMessage(saved, notification));
      // the shop shows the same cards, so load them again
      loadCatalog();
    } catch (err) {
      setError(`${product.name}: ${fieldErrors(err).discountPercent ?? err.message}`);
      setMessage('');
      // 409: the card was taken off sale in the meantime, so it leaves the list
      if (err.status === 409) setReload(count => count + 1);
    } finally {
      setSaving(null);
    }
  }

  let content;
  if (resource.status === 'loading') {
    content = <Loading>Loading cards...</Loading>;
  } else if (resource.status === 'error') {
    content = <RequestError message={`Cards could not be loaded. ${resource.error}`} onRetry={() => setReload(count => count + 1)} />;
  } else if (products.length === 0) {
    content = <div className="empty"><h2>No cards on sale</h2><p>Cards that are on sale in the shop show up here.</p></div>;
  } else {
    content = <div className="table-wrap">
      <table className="data-table">
        <thead><tr>
          <th scope="col">Card</th><th scope="col">Serial number</th><th scope="col" className="number">Price</th>
          <th scope="col" className="number">Customer pays</th><th scope="col">Discount</th>
        </tr></thead>
        <tbody>
          {products.map(product => <tr key={product.id}>
            <th scope="row">{product.name}</th>
            <td>{product.serial}</td>
            <td className="number">{money(product.price)}</td>
            <td className="number">{money(product.salePrice)}</td>
            <td>
              {/* noValidate: our own message explains a wrong discount, not the browser's bubble */}
              <form className="row-actions" onSubmit={event => save(event, product)} noValidate>
                <input className="stock-input" type="number" min="0" max={MAX_DISCOUNT} step="1" aria-label={`Discount for ${product.name} in percent`}
                  value={drafts[product.id] ?? String(product.discountPercent)}
                  onChange={event => setDrafts({ ...drafts, [product.id]: event.target.value })} />
                <span aria-hidden="true">%</span>
                <button className="small-button" type="submit" disabled={saving === product.id} aria-label={`Save discount for ${product.name}`}>Save</button>
              </form>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>;
  }

  const onDiscount = products.filter(product => product.discountPercent > 0).length;
  return <>
    <div className="toolbar">
      <h2>Discounts</h2>
      {resource.status === 'ready' && <p className="toolbar-note">{onDiscount} of {plural(products.length, 'card')} on discount</p>}
    </div>
    <p className="save-message" role="status">{message}</p>
    {error && <p className="account-error" role="alert">{error}</p>}
    {content}
  </>;
}

function InvoiceTab() {
  const { authorizedRequest } = useShop();
  const [range, setRange] = useState(() => lastDays(30));
  const [page, setPage] = useState(1);
  const [resource, setResource] = useState({ status: 'loading', invoices: [], count: 0, totalAmount: 0, totalPages: 1 });
  const [reload, setReload] = useState(0);
  // id of the invoice whose PDF is being downloaded
  const [opening, setOpening] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setResource({ status: 'loading', invoices: [], count: 0, totalAmount: 0, totalPages: 1 });
    loadInvoices(authorizedRequest, { ...range, page }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setResource({ status: 'ready', ...result }); })
      .catch(err => {
        if (!controller.signal.aborted) setResource({ status: 'error', invoices: [], count: 0, totalAmount: 0, totalPages: 1, error: err.message });
      });
    return () => controller.abort();
  }, [authorizedRequest, range, page, reload]);

  function changeRange(next) {
    setRange(next);
    setPage(1);
    setError('');
  }

  // save = true downloads the file, otherwise it opens in a new tab to look at it or print it
  async function showPdf(invoice, save) {
    setOpening(invoice.id);
    setError('');
    try {
      const url = await fetchInvoicePdf(invoice.pdfUrl);
      if (save) {
        const link = document.createElement('a');
        link.href = url;
        link.download = `${invoice.number}.pdf`;
        link.click();
      } else if (!window.open(url, '_blank')) {
        setError(`${invoice.number}: The browser blocked the new tab. Use Download instead.`);
      }
      // the new tab or the download gets a minute to read the file
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      setError(`${invoice.number}: ${err.message}`);
    } finally {
      setOpening(null);
    }
  }

  let list;
  if (resource.status === 'loading') {
    list = <Loading>Loading invoices...</Loading>;
  } else if (resource.status === 'error') {
    list = <RequestError message={`Invoices could not be loaded. ${resource.error}`} onRetry={() => setReload(count => count + 1)} />;
  } else if (resource.invoices.length === 0) {
    list = <div className="empty"><h2>No invoices in these days</h2><p>Every order gets an invoice. Try other days.</p></div>;
  } else {
    // T00:00:00 reads the day in the browser's time zone, so it is not shown as the day before
    list = <>
      <div className="toolbar">
        <p className="toolbar-note">
          {plural(resource.count, 'invoice')} from {formatDate(`${range.from}T00:00:00`)} to {formatDate(`${range.to}T00:00:00`)}, {money(resource.totalAmount)} in total
        </p>
        <button className="secondary no-print" type="button" onClick={() => window.print()}>Print list</button>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <th scope="col">Invoice</th><th scope="col">Date</th><th scope="col">Order</th><th scope="col">Customer</th>
            <th scope="col" className="number">Total</th><th scope="col" className="no-print">PDF</th>
          </tr></thead>
          <tbody>
            {resource.invoices.map(invoice => <tr key={invoice.id}>
              <th scope="row">{invoice.number}</th>
              <td>{formatDate(invoice.createdAt)}</td>
              <td>#{invoice.orderId}<small className="id-note">{statusLabels[invoice.orderStatus]}</small></td>
              <td>{invoice.customerName}<small className="id-note">{invoice.customerEmail}</small></td>
              <td className="number">{money(invoice.total)}</td>
              <td className="no-print">{invoice.pdfUrl
                ? <div className="row-actions">
                  <button className="small-button" type="button" disabled={opening === invoice.id} onClick={() => showPdf(invoice, false)}
                    aria-label={`Open the PDF of ${invoice.number}`}>Open PDF</button>
                  <button className="small-button" type="button" disabled={opening === invoice.id} onClick={() => showPdf(invoice, true)}
                    aria-label={`Download ${invoice.number}`}>Download</button>
                </div>
                : 'Not ready yet'}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </>;
  }

  return <>
    <div className="toolbar"><h2>Invoices</h2></div>
    <DateRangeForm range={range} onChange={changeRange} submitLabel="Show invoices" />
    {error && <p className="account-error" role="alert">{error}</p>}
    {list}
    {resource.status === 'ready' && resource.totalPages > 1 && <div className="pager no-print">
      <button className="secondary" type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {resource.totalPages}</span>
      <button className="secondary" type="button" disabled={page >= resource.totalPages} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </>;
}
