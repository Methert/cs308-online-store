import { useState } from 'react';
import { Link } from 'react-router';
import { cardPath } from '../state/card-links.js';
import { money } from '../state/cart.js';
import { rarityLabel, useCatalog } from '../state/catalog.js';
import { useShop } from '../state/ShopContext.jsx';
import { WishlistButton } from './WishlistButton.jsx';

// The card's picture from the backend, or the placeholder for the sample cards.
export function CardImage({ card, alt = '', loading = 'eager' }) {
  return <img src={card.imageUrl ?? '/assets/card-preview.svg'} alt={alt} width="245" height="342"
    loading={loading} style={{ backgroundColor: card.tone }} />;
}

// "151 · #199/165" for API cards; the sample cards keep their original label.
export function cardLabel(card) {
  return card.setName ? `${card.setName} · #${card.number}` : `Scarlet & Violet 151 · #${card.id}`;
}

export function AddToBagButton({ card, confirmed = false }) {
  const { cart, updateQuantity, authStatus, cartStatus, cartBusy, mergePending } = useShop();
  const { source } = useCatalog();
  const [quantityToAdd, setQuantityToAdd] = useState(1);
  const item = cart.find(row => row.id === card.id);
  const inBag = item?.quantity ?? 0;
  const stock = Math.min(card.stock, item?.card?.stock ?? card.stock);
  const remaining = Math.max(0, Math.min(stock, 99) - inBag);
  const selected = Math.min(quantityToAdd, remaining);
  const busy = (!confirmed && source !== 'api') || authStatus !== 'ready'
    || cartStatus !== 'ready' || cartBusy || mergePending;
  const label = !stock ? 'Sold out' : inBag >= stock ? 'All in bag' : inBag >= 99 ? 'Bag limit reached' : 'Add to bag';

  async function addToBag() {
    if (await updateQuantity(card.id, selected)) setQuantityToAdd(1);
  }

  return <div className="add-to-bag">
    {remaining > 0 && <label className="add-quantity">
      <span>Quantity</span>
      <select aria-label={`Quantity to add: ${card.name}`} value={selected} disabled={busy}
        onChange={event => setQuantityToAdd(Number(event.target.value))}>
        {Array.from({ length: remaining }, (_, index) => index + 1).map(quantity =>
          <option key={quantity} value={quantity}>{quantity}</option>)}
      </select>
    </label>}
    <button className="add" type="button" disabled={busy || remaining === 0} aria-label={`${label}: ${card.name}`} onClick={addToBag}>
      {label}
    </button>
  </div>;
}

export function Stock({ card }) {
  return <p className={card.stock ? 'stock' : 'stock sold'}>{card.stock ? `${card.stock} in stock` : 'Out of stock'}</p>;
}

export function CardPrice({ card, quantity = 1, suffix = '' }) {
  return <span className="card-price">
    <strong>{money(card.price * quantity)}{suffix}</strong>
    {card.discountPercent > 0 && <del aria-label="Original price">{money(card.originalPrice * quantity)}</del>}
  </span>;
}

export function ProductCard({ card, from = '/' }) {
  return <article className="product" style={{ '--card-tone': card.tone }}>
    <Link className="product-link" to={cardPath(card)} state={{ from }} aria-label={`View ${card.name} details`}>
      <div className="product-art">
        <span className="rarity">{rarityLabel(card)}</span>
        <CardImage card={card} loading="lazy" />
      </div>
      <div className="product-caption">
        <p className="card-id">{cardLabel(card)}{card.conditionLabel && ` · ${card.conditionLabel}`}</p>
        <h3 className="card-title">{card.name}</h3>
      </div>
    </Link>
    <div className="product-info">
      <Stock card={card} />
      <div className="product-bottom"><p className="price"><CardPrice card={card} /></p><AddToBagButton card={card} /></div>
      <WishlistButton card={card} />
    </div>
  </article>;
}
