import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { CardImage } from '../components/ProductCard.jsx';
import { money } from '../state/cart.js';
import { findCard, loadCatalog } from '../state/catalog.js';
import { emptyCheckout, formatCardNumber, formatExpiry, invoiceNumber, validateCheckout } from '../state/checkout.js';
import { formatDate } from '../state/orders.js';
import { fromServerOrder } from '../state/orders-api.js';
import { EmptyState, Loading, RequestError } from '../components/RequestState.jsx';
import { useShop } from '../state/ShopContext.jsx';
import './pages.css';


// used to focus the first wrong field
const fieldOrder = ['fullName', 'address', 'city', 'postalCode', 'cardName', 'cardNumber', 'expiry', 'cvv'];

function Field({ id, label, wide = false, error, ...inputProps }) {
  return <div className={wide ? 'account-field wide' : 'account-field'}>
    <label htmlFor={id}>{label}</label>
    <input id={id} name={id} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} {...inputProps} />
    {error && <p className="account-error" id={`${id}-error`}>{error}</p>}
  </div>;
}

export function CheckoutPage() {
  const { cart, cents, user, placeOrder, authStatus, retrySession, cartStatus, cartBusy, mergePending } = useShop();
  const [fields, setFields] = useState(emptyCheckout);
  const [errors, setErrors] = useState({});
  const [orderError, setOrderError] = useState('');
  const [paying, setPaying] = useState(false);
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(false);
  const resultHeading = useRef(null);
  const pending = useRef(false);

  useEffect(() => {
    if (result) resultHeading.current?.focus();
  }, [result]);

  // bag rows with the same name and price the shop shows
  const items = cart.filter(item => item.card ?? findCard(item.id)).map(item => {
    const card = item.card ?? findCard(item.id);
    return { id: card.id, name: card.name, price: card.price, quantity: item.quantity, card };
  });

  function updateField(event) {
    const { name } = event.target;
    let value = event.target.value;
    if (name === 'cardNumber') value = formatCardNumber(value);
    if (name === 'expiry') value = formatExpiry(value);
    if (name === 'cvv') value = value.replace(/\D/g, '').slice(0, 3);
    setFields(current => ({ ...current, [name]: value }));
  }

  async function pay(event) {
    event.preventDefault();
    if (pending.current || cartBusy || cartStatus !== 'ready' || mergePending) return;
    const formErrors = validateCheckout(fields);
    setErrors(formErrors);
    const firstWrong = fieldOrder.find(name => formErrors[name]);
    if (firstWrong) {
      document.getElementById(firstWrong).focus();
      return;
    }

    if (items.some(item => item.quantity > Math.min(item.card.stock, 99))) {
      setOrderError('Some quantities exceed the available stock or the 99-copy limit. Reduce them in your bag before checkout.');
      return;
    }
    pending.current = true;
    setOrderError('');
    setPaying(true);
    try {
      const data = await placeOrder({
        deliveryAddress: `${fields.fullName.trim()}, ${fields.address.trim()}, ${fields.city.trim()} ${fields.postalCode.trim()}`,
        paymentInfo: { cardHolder: fields.cardName.trim(), cardNumber: fields.cardNumber.replace(/\s/g, '') },
      });
      const order = {
        ...fromServerOrder(data), cardLast4: fields.cardNumber.replace(/\s/g, '').slice(-4),
        // the buyer is copied, so the invoice stays the same even if the account changes later
        buyer: { name: user.name, email: user.email, taxId: user.taxId },
      };
      setFields(emptyCheckout);
      setResult({ approved: true, order });
      loadCatalog();
    } catch (error) {
      if (error.status === 402) setResult({ approved: false, message: error.message });
      else setOrderError(error.status === 0
        ? `${error.message} Check My orders before submitting again, because the order may have been received.` : error.message);
    } finally { pending.current = false; setPaying(false); }
  }

  function tryAgain() {
    // new card details, the delivery address stays
    setFields({ ...fields, cardNumber: '', expiry: '', cvv: '' });
    setRetry(true);
    setResult(null);
  }

  if (result && result.approved) {
    const { order } = result;
    let subtotal = 0;
    for (const item of order.items) subtotal += item.price * item.quantity;
    return <section className="page bank-result approved" aria-labelledby="result-title">
      <div className="result-icon no-print" aria-hidden="true">✓</div>
      <h1 id="result-title" ref={resultHeading} tabIndex="-1">Payment approved</h1>
      <p>Thank you! Order #{order.id} is now processing.</p>
      {/* the invoice on the screen, with the same details as the PDF that is emailed */}
      <article className="panel receipt invoice" aria-labelledby="invoice-title">
        <div className="invoice-top">
          <div><h2 id="invoice-title">Invoice</h2><p>Peko Cards</p></div>
          <dl className="invoice-details">
            <div><dt>Invoice no.</dt><dd>{invoiceNumber(order)}</dd></div>
            <div><dt>Order</dt><dd>#{order.id}</dd></div>
            <div><dt>Date</dt><dd>{formatDate(order.date)}</dd></div>
          </dl>
        </div>
        <div className="invoice-parties">
          <div>
            <h3>Billed to</h3>
            <p>{order.buyer.name}</p>
            <p>{order.buyer.email}</p>
            {order.buyer.taxId && <p>Tax ID {order.buyer.taxId}</p>}
          </div>
          <div><h3>Deliver to</h3><p>{order.address}</p></div>
        </div>
        <div className="invoice-lines" role="region" aria-label="Invoice line items" tabIndex={0}>
          <table className="invoice-table">
            <thead><tr>
              <th scope="col">Card</th><th scope="col" className="number">Qty</th>
              <th scope="col" className="number">Unit price</th><th scope="col" className="number">Amount</th>
            </tr></thead>
            <tbody>
              {order.items.map(item => <tr key={item.id}>
                <th scope="row">{item.name}</th>
                <td className="number">{item.quantity}</td>
                <td className="number">{money(item.price)}</td>
                <td className="number">{money(item.price * item.quantity)}</td>
              </tr>)}
            </tbody>
            <tfoot>
              <tr><th scope="row" colSpan="3">Subtotal</th><td className="number">{money(subtotal)}</td></tr>
              <tr><th scope="row" colSpan="3">Shipping</th><td className="number">Free</td></tr>
              <tr className="total"><th scope="row" colSpan="3">Total paid</th><td className="number">{money(order.total)}</td></tr>
            </tfoot>
          </table>
        </div>
        <p>Paid with the card ending in {order.cardLast4}.</p>
        <p>A PDF copy of this invoice is emailed to {order.buyer.email}.</p>
      </article>
      <div className="result-actions no-print">
        <Link className="add" to="/orders" state={{ newOrderId: order.id }}>View my orders</Link>
        <button className="secondary" type="button" onClick={() => window.print()}>Print invoice</button>
        <Link className="secondary" to="/">Continue shopping</Link>
      </div>
    </section>;
  }

  if (result) {
    return <section className="page bank-result declined" aria-labelledby="result-title">
      <div className="result-icon" aria-hidden="true">✕</div>
      <h1 id="result-title" ref={resultHeading} tabIndex="-1">Payment declined</h1>
      <p>{result.message} Nothing was charged and your bag is still saved.</p>
      <div className="result-actions">
        <button className="add" type="button" onClick={tryAgain}>Try another card</button>
        <Link className="secondary" to="/">Back to shop</Link>
      </div>
    </section>;
  }

  let content;
  if (authStatus === 'loading') {
    content = <Loading>Checking your account...</Loading>;
  } else if (authStatus === 'error') {
    content = <RequestError message="Your account could not be checked before checkout." onRetry={retrySession} />;
  } else if (cartStatus === 'loading' && !paying) {
    content = <Loading>Loading your bag...</Loading>;
  } else if (cartStatus === 'error' || mergePending) {
    content = <p className="field-help">Reload or combine your bag using the message above before checkout.</p>;
  } else if (items.length === 0 && !paying) {
    content = <EmptyState title="Your bag is empty" description="Add a card from the shop before you check out.">
      <Link className="secondary" to="/">Browse cards</Link>
    </EmptyState>;
  } else if (!user) {
    // Req. 4: browsing works without an account, ordering needs one
    content = <EmptyState title="Sign in to place your order" description="Your bag is saved and will still be here after you sign in.">
      <Link className="add" to="/sign-in" state={{ from: '/checkout' }}>Sign in</Link>
      <Link className="secondary" to="/sign-up" state={{ from: '/checkout' }}>Create an account</Link>
    </EmptyState>;
  } else {
    content = <form className="checkout-layout" onSubmit={pay} noValidate>
      <div className="checkout-fields">
        <fieldset className="panel" disabled={paying}>
          <legend>Delivery</legend>
          <div className="form-grid">
            <Field id="fullName" label="Full name" wide autoComplete="name" value={fields.fullName} error={errors.fullName} onChange={updateField} />
            <Field id="address" label="Address" wide autoComplete="street-address" value={fields.address} error={errors.address} onChange={updateField} />
            <Field id="city" label="City" autoComplete="address-level2" value={fields.city} error={errors.city} onChange={updateField} />
            <Field id="postalCode" label="Postal code" autoComplete="postal-code" inputMode="numeric" maxLength="5" value={fields.postalCode} error={errors.postalCode} onChange={updateField} />
          </div>
        </fieldset>
        <fieldset className="panel" disabled={paying}>
          <legend>Payment</legend>
          <div className="test-cards"><strong>School project payment simulation</strong><p>Use sample card details only, such as 4242 4242 4242 4242, a future expiry date and a 3-digit CVV. No real payment is made.</p></div>
          <div className="form-grid">
            <Field id="cardName" label="Name on card" wide autoComplete="cc-name" value={fields.cardName} error={errors.cardName} onChange={updateField} />
            <Field id="cardNumber" label="Card number" wide className="card-input" autoComplete="cc-number" inputMode="numeric" maxLength="19"
              placeholder="1234 5678 9012 3456" autoFocus={retry} value={fields.cardNumber} error={errors.cardNumber} onChange={updateField} />
            <Field id="expiry" label="Expiry date" className="card-input" autoComplete="cc-exp" inputMode="numeric" maxLength="5"
              placeholder="MM/YY" value={fields.expiry} error={errors.expiry} onChange={updateField} />
            <Field id="cvv" label="CVV" className="card-input" autoComplete="cc-csc" inputMode="numeric" maxLength="3"
              placeholder="123" value={fields.cvv} error={errors.cvv} onChange={updateField} />
          </div>
        </fieldset>
      </div>
      <aside className="panel summary" aria-labelledby="summary-title">
        <h2 id="summary-title">Order summary</h2>
        <ul className="summary-items">
          {items.map(item => <li key={item.id}>
            <CardImage card={item.card} />
            <span>{item.name}<small>{item.quantity} × {money(item.price)}</small></span>
            <strong>{money(item.price * item.quantity)}</strong>
          </li>)}
        </ul>
        <div className="summary-row"><span>Subtotal</span><span>{money(cents)}</span></div>
        <div className="summary-row"><span>Shipping</span><span>Free</span></div>
        <div className="summary-row total"><span>Total</span><span>{money(cents)}</span></div>
        <button className="add pay-button" type="submit" disabled={paying || cartBusy || cartStatus !== 'ready' || mergePending}>{paying ? 'Placing order...' : `Pay ${money(cents)}`}</button>
        {paying && <Loading>Placing your order...</Loading>}
      </aside>
    </form>;
  }

  return <section className="page" aria-labelledby="checkout-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading">
      <div><h1 id="checkout-title">Checkout</h1><p>Enter your delivery address and card to place the order.</p></div>
    </div>
    {orderError && <><RequestError message={orderError} /><Link className="secondary" to="/orders">Check My orders</Link></>}
    {content}
  </section>;
}
