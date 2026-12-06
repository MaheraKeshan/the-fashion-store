import { useCallback, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { CartDrawer } from './CartDrawer';
import { useCartStore } from './cartStore';

export function ShoppingBagLink() {
  const [isOpen, setIsOpen] = useState(false);
  const itemCount = useCartStore((state) =>
    state.items.reduce((total, item) => total + item.quantity, 0),
  );
  const closeDrawer = useCallback(() => setIsOpen(false), []);

  return (
    <>
      <button
        className="icon-button bag-link"
        type="button"
        aria-label={`Shopping bag, ${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? 'cart-drawer' : undefined}
        onClick={() => setIsOpen(true)}
      >
        <ShoppingBag />
        {itemCount > 0 && <span className="cart-count">{itemCount}</span>}
      </button>
      {isOpen && <CartDrawer onClose={closeDrawer} />}
    </>
  );
}
