import { Link } from 'react-router';
import { ProductCard } from '../components/ProductCard.jsx';
import { Loading, RequestError } from '../components/RequestState.jsx';
import { useShop } from '../state/ShopContext.jsx';
import { useWishlist } from '../state/WishlistContext.jsx';

export function WishlistPage({ onDetails }) {
  const { user, authStatus, retrySession } = useShop();
  const { cards, status, error, retry } = useWishlist();

  let content;
  if (authStatus === 'loading') content = <Loading>Checking your account…</Loading>;
  else if (authStatus === 'error') content = <RequestError message="Your account could not be checked." onRetry={retrySession} />;
  else if (!user) content = <div className="empty">
    <h2>Sign in to see your wish list</h2>
    <Link className="add" to="/sign-in" state={{ from: '/wishlist' }}>Sign in</Link>
  </div>;
  else if (user.role !== 'customer') content = <div className="empty"><p>Wish lists are available to customer accounts.</p></div>;
  else if (status === 'loading') content = <Loading>Loading your wish list…</Loading>;
  else if (status === 'error') content = <RequestError message={error} onRetry={retry} />;
  else if (!cards.length) content = <div className="empty">
    <h2>Your wish list is empty</h2>
    <Link className="secondary" to="/">Browse cards</Link>
  </div>;
  else content = <div className="product-grid">{cards.map(card => <ProductCard key={card.id} card={card} onDetails={onDetails} />)}</div>;

  return <section className="page" aria-labelledby="wishlist-title">
    <Link className="back-link" to="/">← Back to shop</Link>
    <div className="catalog-heading"><h1 id="wishlist-title">My wish list</h1></div>
    {content}
  </section>;
}
