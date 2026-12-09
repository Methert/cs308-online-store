import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { toCard } from './catalog.js';
import { useShop } from './ShopContext.jsx';

const WishlistContext = createContext(null);

export function WishlistProvider({ children }) {
  const { user, authStatus, authorizedRequest } = useShop();
  const owner = authStatus === 'ready' && user?.role === 'customer' ? user.id : null;
  const [resource, setResource] = useState(null);
  const [reload, setReload] = useState(0);
  const [mutation, setMutation] = useState(null);
  const pending = useRef(null);

  useEffect(() => {
    if (owner === null) {
      setResource(null);
      setMutation(null);
      return;
    }
    const controller = new AbortController();
    setResource({ owner, status: 'loading', cards: [] });
    setMutation(null);
    authorizedRequest('/wishlist', { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) {
        setResource({ owner, status: 'ready', cards: data.items.map(item => toCard(item.product)) });
      }
    }).catch(error => {
      if (!controller.signal.aborted) setResource({ owner, status: 'error', cards: [], error: error.message });
    });
    return () => controller.abort();
  }, [owner, authorizedRequest, reload]);

  const current = resource?.owner === owner ? resource : null;
  const cards = current?.cards ?? [];
  const busy = mutation?.owner === owner && Boolean(mutation?.busy);

  async function toggle(productId) {
    if (owner === null || current?.status !== 'ready' || pending.current?.owner === owner) return;
    const operation = { owner, productId };
    pending.current = operation;
    setMutation({ ...operation, busy: true });
    const saved = cards.some(card => card.id === productId);
    try {
      const data = saved
        ? await authorizedRequest(`/wishlist/${productId}`, { method: 'DELETE' })
        : await authorizedRequest('/wishlist', { method: 'POST', body: { productId } });
      const added = saved ? [] : [toCard(data.item.product)];
      setResource(previous => previous?.owner === owner
        ? { ...previous, cards: [...added, ...previous.cards.filter(card => card.id !== productId)] }
        : previous);
      if (pending.current === operation) setMutation(null);
    } catch (error) {
      if (pending.current === operation) setMutation({ ...operation, error: error.message });
    } finally {
      if (pending.current === operation) pending.current = null;
    }
  }

  return <WishlistContext.Provider value={{
    cards, status: current?.status ?? 'loading', error: current?.error,
    mutation: mutation?.owner === owner ? mutation : null, busy, toggle,
    retry: () => setReload(value => value + 1),
  }}>{children}</WishlistContext.Provider>;
}

export function useWishlist() {
  return useContext(WishlistContext);
}
