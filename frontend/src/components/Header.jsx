import { Link, useLocation, useNavigate } from 'react-router';
import { useShop } from '../state/ShopContext.jsx';

export function Brand() {
  return <Link className="brand" to="/" aria-label="Peko Cards home">
    <img className="brand-mark" src="/assets/morpeko-full-belly.svg" width="32" height="32" alt="" />
    <span><span className="brand-accent">Peko</span> Cards</span>
  </Link>;
}

export function Header({ onOpenBag }) {
  const { user, count, signOut, authStatus, cartStatus, cartBusy, retrySession } = useShop();
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  const from = pathname === '/sign-in' || pathname === '/sign-up' ? state?.from : `${pathname}${search}${hash}`;
  return <header className="header">
    <div className="shell header-inner">
      <Brand />
      <nav className="header-actions" aria-label="Account and bag">
        {authStatus === 'loading' ? <span role="status">Checking account...</span> : authStatus === 'error'
          ? <button className="sign-out-button" type="button" onClick={retrySession}>Retry account</button> : user ? <div className="signed-in-account">
          <Link className="account-identity" to="/profile" aria-label={`Signed in as ${user.name}`} title="My profile">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></svg>
            <span id="display-name" title={user.name}>{user.name}</span>
          </Link>
          <button className="sign-out-button" type="button" disabled={cartBusy} onClick={async () => { await signOut(); navigate('/'); }}>Sign out</button>
        </div> : <div className="guest-actions">
          <Link className="sign-in-link" to="/sign-in" state={{ from }}>Sign in</Link>
          <Link className="sign-up-link" to="/sign-up" state={{ from }}>Sign up</Link>
        </div>}
        {(!user || user.role === 'customer') && <Link className="orders-nav" to="/orders">My orders</Link>}
        {(!user || user.role === 'customer') && <Link className="wishlist-nav" to="/wishlist">Wish list</Link>}
        <button className="cart-button" type="button" onClick={onOpenBag}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16l1 13H3L4 8Zm4 0V6a4 4 0 0 1 8 0v2" /></svg>
          Bag <span id="cart-count">{!count && cartStatus === 'loading' ? '...' : !count && cartStatus === 'error' ? '?' : count}</span>
        </button>
      </nav>
    </div>
  </header>;
}
