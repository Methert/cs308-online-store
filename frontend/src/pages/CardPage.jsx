import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { request } from '../state/api.js';
import { cardPath, cardStockKey } from '../state/card-links.js';
import { loadCatalog, rarityLabel, toCard, useCatalog } from '../state/catalog.js';
import { AddToBagButton, CardImage, CardPrice, Stock, cardLabel } from '../components/ProductCard.jsx';
import { ProductReviews } from '../components/ProductReviews.jsx';
import { EmptyState, Loading, RequestError } from '../components/RequestState.jsx';
import { WishlistButton } from '../components/WishlistButton.jsx';
import './pages.css';

const metadata = [
  ['id', 'Card ID'],
  ['serial', 'Serial number'],
  ['warranty', 'Warranty'],
  ['distributor', 'Distributor'],
];

function CardDetails({ cardId }) {
  const [resource, setResource] = useState({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const heading = useRef(null);

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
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
  }, [cardId, reload]);

  const { card, status, error } = resource;
  useEffect(() => {
    if (card) document.title = `${card.name} | Peko Cards`;
  }, [card]);

  return <>
    <h1 id="detail-title" className="detail-heading" tabIndex={-1} ref={heading}>{card?.name ?? 'Card details'}</h1>
    {status === 'loading' && <Loading>Loading card details...</Loading>}
    {status === 'missing' && <EmptyState title="This card is no longer available." />}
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
          <section className="card-description" aria-labelledby="card-description-title">
            <h2 id="card-description-title">Description</h2>
            <p className="detail-description">{card.description}</p>
          </section>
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
  </>;
}

export function CardPage() {
  const { stockKey, cardId } = useParams();
  const location = useLocation();
  const { cards, source, error } = useCatalog();
  const backToWishlist = location.state?.from === '/wishlist';
  const legacyId = /^[1-9]\d*$/.test(cardId) && Number(cardId) <= 2147483647 ? Number(cardId) : null;
  const listing = stockKey
    ? cards.find(card => cardStockKey(card) === stockKey)
    : cards.find(card => card.id === legacyId);

  useEffect(() => {
    if (stockKey && source === 'idle') loadCatalog();
  }, [stockKey, source]);

  if (listing && location.pathname !== cardPath(listing)) {
    return <Navigate replace to={cardPath(listing)} state={location.state} />;
  }

  const productId = listing?.id ?? legacyId;
  let content;
  if (productId) {
    content = <CardDetails key={productId} cardId={productId} />;
  } else {
    let message = <EmptyState title="This card is no longer available." />;
    if (stockKey && (source === 'idle' || source === 'loading')) message = <Loading>Loading card details...</Loading>;
    if (stockKey && source === 'error') message = <RequestError message={error} onRetry={() => loadCatalog()} />;
    content = <><h1 id="detail-title" className="detail-heading">Card details</h1>{message}</>;
  }

  return <section className="page card-page" aria-labelledby="detail-title">
    <Link className="back-link" to={backToWishlist ? '/wishlist' : '/'}>
      <span aria-hidden="true">← </span>{backToWishlist ? 'Back to wish list' : 'Back to shop'}
    </Link>
    {content}
  </section>;
}
