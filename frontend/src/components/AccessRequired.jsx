import { Link, useLocation } from 'react-router';
import { useShop } from '../state/ShopContext.jsx';

// Shown on a staff page when the visitor does not have the role of that page.
// role is written like "Product manager".
export function AccessRequired({ role }) {
  const { user } = useShop();
  const { pathname } = useLocation();
  return <section className="page">
    <div className="empty">
      <h1>{role} access required</h1>
      <p>Sign in with a {role.toLowerCase()} account to open this page.</p>
      {/* after signing in the visitor comes back to this page */}
      {!user && <div className="empty-actions"><Link className="secondary" to="/sign-in" state={{ from: pathname }}>Sign in</Link></div>}
    </div>
  </section>;
}
