import { useEffect, useState } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router';
import { Brand, Header } from './components/Header.jsx';
import { CartDialog } from './components/CartDialog.jsx';
import { ProductDialog } from './components/ProductDialog.jsx';
import { AccountPage } from './pages/AccountPage.jsx';
import { CatalogPage } from './pages/CatalogPage.jsx';
import { CheckoutPage } from './pages/CheckoutPage.jsx';
import { DeliveriesPage } from './pages/DeliveriesPage.jsx';
import { ManagePage } from './pages/ManagePage.jsx';
import { OrdersPage } from './pages/OrdersPage.jsx';
import { ProfilePage } from './pages/ProfilePage.jsx';
import { WishlistPage } from './pages/WishlistPage.jsx';
import { ReturnsPage } from './pages/ReturnsPage.jsx';
import { RevenuePage } from './pages/RevenuePage.jsx';
import { SalesPage } from './pages/SalesPage.jsx';
import { useShop } from './state/ShopContext.jsx';
import { WishlistProvider } from './state/WishlistContext.jsx';
import { BagStatus } from './components/BagStatus.jsx';
import { StaffNav } from './components/StaffNav.jsx';
import { SupportChatWidget } from './components/SupportChatWidget.jsx';

export function App() {
  return <WishlistProvider><ShopApp /></WishlistProvider>;
}

function ShopApp() {
  const location = useLocation();
  const { message, sessionError, user } = useShop();
  const [bagOpen, setBagOpen] = useState(false);
  const [selectedCard, setSelectedCard] = useState(null);
  const [filters, setFilters] = useState({ query: '', rarity: 'all', sort: 'popular', descriptions: false });

  useEffect(() => {
    const titles = {
      '/sign-in': 'Sign in | Peko Cards', '/sign-up': 'Sign up | Peko Cards',
      '/profile': 'My profile | Peko Cards', '/wishlist': 'My wish list | Peko Cards',
    };
    document.title = titles[location.pathname] ?? 'Peko Cards | Pokémon Trading Cards';
    window.scrollTo(0, 0);
  }, [location.pathname]);

  return <>
    <a className="skip" href="#main">Skip to content</a>
    <Header onOpenBag={() => setBagOpen(true)} />
    <StaffNav />
    <main className="shell" id="main">
      {sessionError && <p className="account-error" role="status">{sessionError}</p>}
      <BagStatus />
      <Routes>
        <Route path="/" element={<CatalogPage filters={filters} onFilters={patch => setFilters(current => ({ ...current, ...patch }))} onDetails={setSelectedCard} />} />
        <Route path="/sign-in" element={<AccountPage key="sign-in" />} />
        <Route path="/sign-up" element={<AccountPage key="sign-up" signUp />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/orders" element={<OrdersPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/wishlist" element={<WishlistPage onDetails={setSelectedCard} />} />
        <Route path="/manage" element={<ManagePage />} />
        <Route path="/deliveries" element={<DeliveriesPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/returns" element={<ReturnsPage />} />
        <Route path="/revenue" element={<RevenuePage />} />
        <Route path="*" element={<section className="account"><h1>Page not found</h1><Link className="back-link" to="/">Back to shop</Link></section>} />
      </Routes>
    </main>
    <footer className="footer">
      <div className="shell footer-inner">
        <Brand />
        <p>CS 308 student project, not affiliated with Nintendo or The Pokémon Company. Card images belong to their owners; prices and stock are sample values.</p>
        <a className="art-credit" href="https://tcgdex.dev">Card data: TCGdex</a>
        <nav className="footer-links" aria-label="More pages">
          <Link to="/orders">My orders</Link>
          {user?.role === 'product_manager' && <Link to="/manage">Staff: manage products</Link>}
        </nav>
      </div>
    </footer>
    <CartDialog open={bagOpen} onClose={() => setBagOpen(false)} />
    <ProductDialog card={selectedCard} onClose={() => setSelectedCard(null)} />
    <SupportChatWidget />
    <p className="toast" role="status">{message}</p>
  </>;
}
