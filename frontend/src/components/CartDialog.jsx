import { useRef } from 'react';
import { Link } from 'react-router';
import { money } from '../state/cart.js';
import { useCatalog } from '../state/catalog.js';
import { useShop } from '../state/ShopContext.jsx';
import { CardImage, CardPrice } from './ProductCard.jsx';
import { Modal } from './Modal.jsx';
import { EmptyState, Loading, RequestError } from './RequestState.jsx';
import { BagStatus } from './BagStatus.jsx';

export function CartDialog({ open, onClose }) {
  const { cart, cents, updateQuantity, cartStatus, cartBusy, mergePending, authStatus, sessionError, retrySession } = useShop();
  const { cards, source } = useCatalog();
  const busy = cartBusy || cartStatus !== 'ready' || mergePending || authStatus !== 'ready';
  const closeButton = useRef(null);
  async function changeItem(item, delta) {
    const saved = await updateQuantity(item.id, delta);
    if (saved && item.quantity + delta === 0) closeButton.current?.focus();
  }
  return <Modal open={open} onClose={onClose} titleId="cart-title" className="cart-dialog">
    <div className="cart-header">
      <h2 id="cart-title">Your bag</h2>
      <button className="close" ref={closeButton} type="button" onClick={onClose} aria-label="Close bag">×</button>
    </div>
    <div className="cart-items">
      {authStatus === 'loading' && <Loading>Checking your account...</Loading>}
      {authStatus === 'error' && <RequestError message={sessionError} onRetry={retrySession} retryLabel="Retry account" />}
      {cartStatus === 'loading' && authStatus === 'ready' && <Loading>Loading your bag...</Loading>}
      <BagStatus />
      {cart.length ? cart.map(item => {
        const catalogCard = cards.find(product => product.id === item.id);
        const card = item.card ?? catalogCard;
        if (!card) return null;
        const distributor = card.distributor ?? catalogCard?.distributor;
        return <article className="cart-row" key={item.id}>
          <CardImage card={card} />
          <div>
            <h3>{card.name}</h3><p><CardPrice card={card} suffix=" each" /></p>
            <p>Distributor: {distributor ?? (source === 'idle' || source === 'loading' ? 'Loading…' : 'Unavailable')}</p>
            <div className="cart-controls">
              <button type="button" disabled={busy || item.quantity - 1 > Math.min(card.stock, 99)} onClick={() => changeItem(item, -1)} aria-label={`Decrease ${card.name} quantity`}>−</button>
              <span aria-label={`Quantity ${item.quantity}`}>{item.quantity}</span>
              <button type="button" onClick={() => changeItem(item, 1)} disabled={busy || item.quantity >= card.stock || item.quantity >= 99} aria-label={`Increase ${card.name} quantity`}>+</button>
              <button type="button" disabled={busy} onClick={() => changeItem(item, -item.quantity)} aria-label={`Remove ${card.name}`}>Remove</button>
            </div>
            {item.quantity > card.stock && <p className="account-error">Only {card.stock} available. Reduce this quantity before checkout.</p>}
            {item.quantity > 99 && <p className="account-error">The limit is 99 copies per card.</p>}
            {item.quantity > Math.min(card.stock, 99) && Math.min(card.stock, 99) > 0 && <button className="small-button" type="button" disabled={busy}
              onClick={() => changeItem(item, Math.min(card.stock, 99) - item.quantity)}>Reduce to {Math.min(card.stock, 99)}</button>}
          </div>
          <CardPrice card={card} quantity={item.quantity} />
        </article>;
      }) : authStatus === 'ready' && cartStatus === 'ready' && !mergePending
        && <EmptyState title="Your bag is empty" description="Browse the catalog to add a card." />}
    </div>
    {cart.length > 0 && <div className="cart-summary">
      <div><strong>Subtotal</strong><strong>{money(cents)}</strong></div>
      {!busy && !cart.some(item => item.quantity > Math.min(item.card.stock, 99))
        ? <Link className="add checkout-link" to="/checkout" onClick={onClose}>Go to checkout</Link>
        : <p className="field-help">Finish updating your bag before checkout.</p>}
    </div>}
  </Modal>;
}
