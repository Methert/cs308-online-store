import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { request } from '../state/api.js';
import { rarityLabel, toCard } from '../state/catalog.js';
import { AddToBagButton, CardImage, CardPrice, Stock, cardLabel } from '../components/ProductCard.jsx';
import { ProductReviews } from '../components/ProductReviews.jsx';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { WishlistButton } from '../components/WishlistButton.jsx';
import './pages.css';

const metadata = [
  ['serial', 'Serial number'],
  ['warranty', 'Warranty'],
  ['distributor', 'Distributor'],
];

function CardDetails({ cardId, backToWishlist }) {
  const validId = /^[1-9]\d*$/.test(cardId) && Number(cardId) <= 2147483647;
  const [resource, setResource] = useState({ status: validId ? 'loading' : 'missing' });
  const [reload, setReload] = useState(0);
  const heading = useRef(null);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    request(`/products/${cardId}`, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setResource({ status: 'ready', card: toCard(data.product) });
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setResource({ status: error.status === 404 ? 'missing' : 'error', error: error.message });
        }
      });
    return () => controller.abort();
  }, [cardId, validId, reload]);

  const { card, status, error } = resource;
  useEffect(() => {
    if (card) document.title = `${card.name} | Peko Cards`;
  }, [card]);

  return <section className="page card-page" aria-labelledby="detail-title">
    <Link className="back-link" to={backToWishlist ? '/wishlist' : '/'}>
      <span aria-hidden="true">← </span>{backToWishlist ? 'Back to wish list' : 'Back to shop'}
    </Link>
    <h1 id="detail-title" className="detail-heading" tabIndex={-1} ref={heading}>{card?.name ?? 'Card details'}</h1>
    {status === 'loading' && <Loading>Loading card details...</Loading>}
    {status === 'missing' && <RequestError message="This card is no longer available." />}
    {status === 'error' && <RequestError message={error} onRetry={() => {
      setResource({ status: 'loading' });
      setReload(value => value + 1);
    }} />}
    {card && <>
      <div className="detail" style={{ '--card-tone': card.tone }}>
        <div className="detail-art"><CardImage card={card} alt={card.imageUrl ? `${card.name} card` : 'Placeholder card artwork'} /></div>
        <div>
          <p className="card-id">{cardLabel(card)}</p>
          <p className="detail-description">{rarityLabel(card)} · {card.conditionLabel ?? 'Near mint'} · English</p>
          <p className="detail-description">{card.description}</p>
          <dl className="card-metadata">
            {metadata.filter(([field]) => card[field]).map(([field, label]) => <div key={field}>
              <dt>{label}</dt><dd>{card[field]}</dd>
            </div>)}
          </dl>
          <Stock card={card} />
          <p className="price"><CardPrice card={card} /></p>
          <AddToBagButton card={card} confirmed />
          <WishlistButton card={card} showRetry />
        </div>
      </div>
      <ProductReviews productId={card.id} />
    </>}
  </section>;
}

export function CardPage() {
  const { cardId } = useParams();
  const location = useLocation();
  return <CardDetails key={cardId} cardId={cardId} backToWishlist={location.state?.from === '/wishlist'} />;
}
