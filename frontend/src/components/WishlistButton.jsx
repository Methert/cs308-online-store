import { Link, useLocation } from 'react-router';
import { useShop } from '../state/ShopContext.jsx';
import { useWishlist } from '../state/WishlistContext.jsx';

export function WishlistButton({ card, onNavigate }) {
  const { user, authStatus } = useShop();
  const location = useLocation();
  const wishlist = useWishlist();
  if (authStatus !== 'ready' || !wishlist || (user && user.role !== 'customer')) return null;
  if (!user) return <Link className="secondary wishlist-button" to="/sign-in"
    state={{ from: location.pathname }} onClick={onNavigate} aria-label={`Sign in to save ${card.name} to your wish list`}>
    Save to wish list
  </Link>;

  const { cards, status, mutation, busy, toggle, retry } = wishlist;
  const saved = cards.some(item => item.id === card.id);
  const label = saved ? 'Remove from wish list' : 'Save to wish list';
  const failure = mutation?.productId === card.id ? mutation.error : null;

  return <div className="wishlist-control">
    <button type="button" className="secondary wishlist-button" disabled={status !== 'ready' || busy}
      aria-label={`${label}: ${card.name}`} onClick={() => toggle(card.id)}>
      {mutation?.productId === card.id && mutation.busy ? 'Updating…' : label}
    </button>
    {failure && <p className="account-error" role="alert">{failure}</p>}
    {status === 'error' && onNavigate && <button className="secondary" type="button" onClick={retry}>Retry loading wish list</button>}
  </div>;
}
