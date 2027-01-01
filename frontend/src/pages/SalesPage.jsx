import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AccessRequired } from '../components/AccessRequired.jsx';
import { DateRangeForm } from '../components/DateRangeForm.jsx';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { fieldErrors } from '../state/api.js';
import { money } from '../state/cart.js';
import { loadCatalog } from '../state/catalog.js';
import { toDollars } from '../state/inventory.js';
import { formatDate, statusLabels } from '../state/orders.js';
import {
  fetchInvoicePdf, isDiscount, isPrice, lastDays, loadAllInvoices, loadInvoices, loadSaleProducts, MAX_DISCOUNT, saveDiscount, savePrice,
} from '../state/sales-api.js';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';

// "1 invoice", "2 invoices"
function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function priceMessage(product, previousPrice) {
  if (product.price === previousPrice) return `${product.name}: The price was not changed.`;
  let text = `${product.name} now costs ${money(product.price)} instead of ${money(previousPrice)}.`;
  // a discount stays on the card when the price changes
  if (product.discountPercent > 0) text += ` With ${product.discountPercent}% off customers pay ${money(product.salePrice)}.`;
  return text;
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

// Sales manager screen (Req. 11): prices and discounts of the cards and the invoices of a date range.
export function SalesPage() {
  const { user, authStatus } = useShop();
  const [tab, setTab] = useState('prices');

  if (authStatus === 'loading') return <Loading>Checking staff access...</Loading>;
  if (user?.role !== 'sales_manager') return <AccessRequired role="Sales manager" />;

  return <section className="page" aria-labelledby="sales-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div>
        <h1 id="sales-title">Prices & invoices</h1>
        <p>Change prices, put cards on discount and look up the invoices of any days.</p>
      </div>
    </div>
    <div className="filters tabs" role="group" aria-label="Sales section">
      <button type="button" aria-pressed={tab === 'prices'} onClick={() => setTab('prices')}>Prices & discounts</button>
      <button type="button" aria-pressed={tab === 'invoices'} onClick={() => setTab('invoices')}>Invoices</button>
    </div>
    {tab === 'prices' ? <PriceTab /> : <InvoiceTab />}
  </section>;
}

// The price and the discount of a card are saved on their own, each has its own Save button.
function PriceTab() {
  const { authorizedRequest } = useShop();
  const [products, setProducts] = useState([]);
  const [resource, setResource] = useState({ status: 'loading', error: '' });
  const [reload, setReload] = useState(0);
  // price and discount inputs that were changed but not saved yet, by product id
  const [priceDrafts, setPriceDrafts] = useState({});
  const [discountDrafts, setDiscountDrafts] = useState({});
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

  // put the card the server sent back into its row, the text that was typed is not needed any more
  function showSaved(saved, setDrafts, text) {
    setProducts(current => current.map(item => (item.id === saved.id ? saved : item)));
    setDrafts(current => {
      const next = { ...current };
      delete next[saved.id];
      return next;
    });
    setError('');
    setMessage(text);
    // the shop shows the same cards, so load them again
    loadCatalog();
  }

  function showError(product, text) {
    setError(`${product.name}: ${text}`);
    setMessage('');
  }

  async function changePrice(event, product) {
    event.preventDefault();
    const value = priceDrafts[product.id] ?? toDollars(product.price);
    if (!isPrice(value)) {
      showError(product, 'The price must be more than $0 with at most 2 decimals.');
      return;
    }
    setSaving(product.id);
    try {
      const { product: saved, previousPrice } = await savePrice(authorizedRequest, product.id, Number(value));
      showSaved(saved, setPriceDrafts, priceMessage(saved, previousPrice));
    } catch (err) {
      showError(product, fieldErrors(err).price ?? err.message);
      // 409: the card was taken off sale in the meantime, so it leaves the list
      if (err.status === 409) setReload(count => count + 1);
    } finally {
      setSaving(null);
    }
  }

  async function changeDiscount(event, product) {
    event.preventDefault();
    const value = discountDrafts[product.id] ?? String(product.discountPercent);
    if (!isDiscount(value)) {
      showError(product, `The discount must be a whole number from 0 to ${MAX_DISCOUNT}.`);
      return;
    }
    setSaving(product.id);
    try {
      const { product: saved, notification } = await saveDiscount(authorizedRequest, product.id, Number(value));
      showSaved(saved, setDiscountDrafts, discountMessage(saved, notification));
    } catch (err) {
      showError(product, fieldErrors(err).discountPercent ?? err.message);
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
          <th scope="col">Card</th><th scope="col">Serial number</th><th scope="col">Price</th>
          <th scope="col" className="number">Customer pays</th><th scope="col">Discount</th>
        </tr></thead>
        <tbody>
          {products.map(product => <tr key={product.id}>
            <th scope="row">{product.name}</th>
            <td>{product.serial}</td>
            <td>
              {/* noValidate: our own message explains a wrong price or discount, not the browser's bubble */}
              <form className="row-actions" onSubmit={event => changePrice(event, product)} noValidate>
                <span aria-hidden="true">$</span>
                <input className="stock-input price-input" type="number" min="0.01" step="0.01" inputMode="decimal" aria-label={`Price for ${product.name} in dollars`}
                  value={priceDrafts[product.id] ?? toDollars(product.price)}
                  onChange={event => setPriceDrafts({ ...priceDrafts, [product.id]: event.target.value })} />
                <button className="small-button" type="submit" disabled={saving === product.id} aria-label={`Save price for ${product.name}`}>Save</button>
              </form>
            </td>
            <td className="number">{money(product.salePrice)}</td>
            <td>
              <form className="row-actions" onSubmit={event => changeDiscount(event, product)} noValidate>
                <input className="stock-input" type="number" min="0" max={MAX_DISCOUNT} step="1" aria-label={`Discount for ${product.name} in percent`}
                  value={discountDrafts[product.id] ?? String(product.discountPercent)}
                  onChange={event => setDiscountDrafts({ ...discountDrafts, [product.id]: event.target.value })} />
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
      <h2>Prices & discounts</h2>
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
  // true after a click on "Print list", while the invoices of every page are loaded
  const [preparing, setPreparing] = useState(false);
  // the invoices of every page while they are printed, otherwise null
  const [printed, setPrinted] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setPrinted(null);
    setResource({ status: 'loading', invoices: [], count: 0, totalAmount: 0, totalPages: 1 });
    loadInvoices(authorizedRequest, { ...range, page }, controller.signal)
      .then(result => { if (!controller.signal.aborted) setResource({ status: 'ready', ...result }); })
      .catch(err => {
        if (!controller.signal.aborted) setResource({ status: 'error', invoices: [], count: 0, totalAmount: 0, totalPages: 1, error: err.message });
      });
    return () => controller.abort();
  }, [authorizedRequest, range, page, reload]);

  // the screen has one page of the list, so every page is loaded before printing
  useEffect(() => {
    if (!preparing) return;
    const controller = new AbortController();
    loadAllInvoices(authorizedRequest, range, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setPrinted({ status: 'ready', ...result });
        setPreparing(false);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setError(`The list could not be printed. ${err.message}`);
        setPreparing(false);
      });
    return () => controller.abort();
  }, [authorizedRequest, range, preparing]);

  // Now the table has every invoice, so the print window can open.
  // When that window is closed the table shows the open page again.
  useEffect(() => {
    if (!printed) return;
    const showPage = () => setPrinted(null);
    window.addEventListener('afterprint', showPage);
    window.print();
    return () => window.removeEventListener('afterprint', showPage);
  }, [printed]);

  function changeRange(next) {
    setRange(next);
    setPage(1);
    setError('');
    // the list of the old days is not printed any more
    setPreparing(false);
  }

  function printList() {
    setError('');
    if (resource.totalPages > 1) setPreparing(true);
    else window.print();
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

  const shown = printed ?? resource;
  let list;
  if (shown.status === 'loading') {
    list = <Loading>Loading invoices...</Loading>;
  } else if (shown.status === 'error') {
    list = <RequestError message={`Invoices could not be loaded. ${shown.error}`} onRetry={() => setReload(count => count + 1)} />;
  } else if (shown.invoices.length === 0) {
    list = <div className="empty"><h2>No invoices in these days</h2><p>Every order gets an invoice. Try other days.</p></div>;
  } else {
    // T00:00:00 reads the day in the browser's time zone, so it is not shown as the day before
    list = <>
      <div className="toolbar">
        <p className="toolbar-note">
          {plural(shown.count, 'invoice')} from {formatDate(`${range.from}T00:00:00`)} to {formatDate(`${range.to}T00:00:00`)}, {money(shown.totalAmount)} in total
        </p>
        <button className="secondary no-print" type="button" disabled={preparing} onClick={printList}>{preparing ? 'Preparing...' : 'Print list'}</button>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <th scope="col">Invoice</th><th scope="col">Date</th><th scope="col">Order</th><th scope="col">Customer</th>
            <th scope="col" className="number">Total</th><th scope="col" className="no-print">PDF</th>
          </tr></thead>
          <tbody>
            {shown.invoices.map(invoice => <tr key={invoice.id}>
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
