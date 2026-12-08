import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence } from 'framer-motion';
import { ShoppingBag } from 'lucide-react';
import { fetchProducts } from '../catalog/productApi';
import { fetchCartQuote } from './cartApi';
import { CartDrawer } from './CartDrawer';
import { useCartStore } from './cartStore';

export function ShoppingBagLink() {
  const [isOpen, setIsOpen] = useState(false);
  const queryClient = useQueryClient();
  const items = useCartStore((state) => state.items);
  const itemCount = items.reduce((total, item) => total + item.quantity, 0);
  const closeDrawer = useCallback(() => setIsOpen(false), []);

  const prefetchDrawerData = useCallback(() => {
    if (items.length > 0) {
      void queryClient.prefetchQuery({
        queryKey: ['cartQuote', items],
        queryFn: () => fetchCartQuote(items),
      });
    }
    void queryClient.prefetchQuery({
      queryKey: ['cartDrawerRecommendations'],
      queryFn: () => fetchProducts({ limit: 8, sort: 'newest' }),
    });
  }, [items, queryClient]);

  return (
    <>
      <button
        className="icon-button bag-link"
        type="button"
        aria-label={`Shopping bag, ${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? 'cart-drawer' : undefined}
        onMouseEnter={prefetchDrawerData}
        onFocus={prefetchDrawerData}
        onClick={() => setIsOpen(true)}
      >
        <ShoppingBag />
        {itemCount > 0 && <span className="cart-count">{itemCount}</span>}
      </button>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isOpen && <CartDrawer key="cart-drawer" onClose={closeDrawer} />}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
