import { useEffect, useLayoutEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Trash2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fetchProducts, type Product } from '../catalog/productApi';
import { fetchCartQuote } from './cartApi';
import { useCartStore } from './cartStore';

interface CartDrawerProps {
  onClose: () => void;
}

const priceFormatter = new Intl.NumberFormat('en-LK', {
  style: 'currency',
  currency: 'LKR',
  maximumFractionDigits: 0,
});

function CartRecommendationCard({
  product,
  onNavigate,
}: {
  product: Product;
  onNavigate: () => void;
}) {
  const image = product.images[0];
  const startingVariant =
    product.variants.find((variant) => variant.isActive && variant.stockQuantity > 0) ??
    product.variants[0];

  return (
    <article className="cart-drawer-recommendation">
      <Link
        className="cart-drawer-recommendation-link"
        to={`/products/${encodeURIComponent(product.slug)}`}
        onClick={onNavigate}
      >
        {image ? (
          <img src={image.url} alt={image.alt} loading="lazy" decoding="async" />
        ) : (
          <span className="cart-drawer-recommendation-fallback">THE FASHION STORE</span>
        )}
        <strong>{product.name}</strong>
        <span>{priceFormatter.format(startingVariant.price)}</span>
      </Link>
    </article>
  );
}

export function CartDrawer({ onClose }: CartDrawerProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const recommendationsRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const items = useCartStore((state) => state.items);
  const setQuantity = useCartStore((state) => state.setQuantity);
  const removeItem = useCartStore((state) => state.removeItem);
  const quoteQuery = useQuery({
    queryKey: ['cartQuote', items],
    queryFn: () => fetchCartQuote(items),
    enabled: items.length > 0,
  });
  const recommendationsQuery = useQuery({
    queryKey: ['cartDrawerRecommendations'],
    queryFn: () => fetchProducts({ limit: 8, sort: 'newest' }),
  });

  useLayoutEffect(() => {
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    const previousPaddingRight = root.style.paddingRight;
    const supportsScrollbarGutter =
      typeof CSS !== 'undefined' && CSS.supports?.('scrollbar-gutter: stable');
    const scrollbarWidth = window.innerWidth - root.clientWidth;

    root.style.overflow = 'hidden';
    if (!supportsScrollbarGutter && scrollbarWidth > 0) {
      root.style.paddingRight = `${scrollbarWidth}px`;
    }

    return () => {
      root.style.overflow = previousOverflow;
      root.style.paddingRight = previousPaddingRight;
    };
  }, []);

  useEffect(() => {
    const previouslyFocusedElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusableElements = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusableElements.length) return;

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocusedElement?.focus({ preventScroll: true });
    };
  }, [onClose]);

  const excludedSlugs = new Set(
    quoteQuery.data?.items.flatMap((item) => (item.product?.slug ? [item.product.slug] : [])) ?? [],
  );
  const recommendations =
    recommendationsQuery.data?.data
      .filter(
        (product) =>
          !excludedSlugs.has(product.slug) &&
          product.variants.some((variant) => variant.isActive && variant.stockQuantity > 0),
      )
      .slice(0, 8) ?? [];

  const scrollRecommendations = (direction: -1 | 1) => {
    recommendationsRef.current?.scrollBy({ left: direction * 200, behavior: 'smooth' });
  };

  return (
    <motion.div
      className="cart-drawer-backdrop"
      role="presentation"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{
        duration: prefersReducedMotion ? 0.16 : 0.28,
        ease: [0.22, 1, 0.36, 1],
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <motion.aside
        ref={dialogRef}
        id="cart-drawer"
        className="cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-drawer-title"
        style={{ willChange: 'transform, opacity' }}
        initial={prefersReducedMotion ? { opacity: 0 } : { x: '100%' }}
        animate={prefersReducedMotion ? { opacity: 1 } : { x: 0 }}
        exit={prefersReducedMotion ? { opacity: 0 } : { x: '100%' }}
        transition={
          prefersReducedMotion
            ? { duration: 0.16, ease: 'easeOut' }
            : { duration: 0.38, ease: [0.16, 1, 0.3, 1] }
        }
      >
        <header className="cart-drawer-header">
          <h2 id="cart-drawer-title">CART</h2>
          <button
            ref={closeButtonRef}
            className="cart-drawer-close"
            type="button"
            aria-label="Close cart"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </button>
        </header>

        <section className="cart-drawer-summary" aria-label="Cart total">
          <div className="cart-drawer-total">
            <strong>
              Total{' '}
              {items.length === 0
                ? priceFormatter.format(0)
                : quoteQuery.isPending
                  ? 'Checking…'
                  : quoteQuery.isError
                    ? 'Unavailable'
                    : quoteQuery.data?.subtotal === null
                      ? 'Review availability'
                      : priceFormatter.format(quoteQuery.data?.subtotal ?? 0)}
            </strong>
            {items.length > 0 && quoteQuery.data?.subtotal !== null && quoteQuery.data && (
              <Link
                className="cart-drawer-checkout"
                to="/checkout"
                onClick={onClose}
              >
                CHECK OUT
              </Link>
            )}
          </div>
          <p>Delivery charges and available areas are confirmed at checkout.</p>
        </section>

        <section className="cart-drawer-items" aria-label="Cart items">
          {items.length === 0 ? (
            <div className="cart-drawer-empty">
              <p>Your bag is waiting for something considered.</p>
              <Link to="/collections/new-arrivals" onClick={onClose}>
                EXPLORE NEW ARRIVALS
              </Link>
            </div>
          ) : (
            <>
              {quoteQuery.isPending && (
                <p className="cart-drawer-status" role="status">
                  Checking prices and availability…
                </p>
              )}
              {quoteQuery.isError && (
                <div className="cart-drawer-error" role="alert">
                  <p>{quoteQuery.error.message}</p>
                  <button
                    type="button"
                    onClick={() => void quoteQuery.refetch()}
                    disabled={quoteQuery.isFetching}
                  >
                    {quoteQuery.isFetching ? 'RETRYING…' : 'TRY AGAIN'}
                  </button>
                </div>
              )}
              {quoteQuery.data?.items.map((item) => {
                const name = item.product?.name ?? 'Unavailable item';
                const description = item.variant
                  ? `${item.variant.color} / ${item.variant.size}`
                  : 'This item is no longer available.';

                return (
                  <article className="cart-drawer-item" key={item.variantId}>
                    {item.product?.image ? (
                      <img src={item.product.image.url} alt={item.product.image.alt} />
                    ) : (
                      <div className="cart-drawer-item-fallback" aria-hidden="true" />
                    )}
                    <div className="cart-drawer-item-info">
                      <div className="cart-drawer-item-heading">
                        {item.product && item.available ? (
                          <Link
                            to={`/products/${encodeURIComponent(item.product.slug)}`}
                            onClick={onClose}
                          >
                            {name}
                          </Link>
                        ) : (
                          <span>{name}</span>
                        )}
                        <button
                          className="cart-drawer-remove"
                          type="button"
                          aria-label={`Remove ${name} from cart`}
                          onClick={() => removeItem(item.variantId)}
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      </div>
                      <p className="cart-drawer-item-variant">{description}</p>
                      <strong className="cart-drawer-item-price">
                        {item.lineTotal === null
                          ? 'Review availability'
                          : priceFormatter.format(item.lineTotal)}
                      </strong>
                      {!item.available && (
                        <p className="cart-drawer-item-unavailable" role="status">
                          {item.availableQuantity > 0
                            ? `Only ${item.availableQuantity} currently available.`
                            : 'This item is no longer available.'}
                        </p>
                      )}
                      <div className="cart-drawer-item-actions">
                        <div className="cart-drawer-quantity">
                          <button
                            type="button"
                            aria-label={`Decrease quantity for ${name}`}
                            disabled={item.quantity <= 1}
                            onClick={() => setQuantity(item.variantId, item.quantity - 1)}
                          >
                            −
                          </button>
                          <span aria-live="polite">{item.quantity}</span>
                          <button
                            type="button"
                            aria-label={`Increase quantity for ${name}`}
                            disabled={
                              item.quantity >= Math.min(item.availableQuantity, 99) ||
                              !item.available
                            }
                            onClick={() => setQuantity(item.variantId, item.quantity + 1)}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </>
          )}
        </section>

        <section className="cart-drawer-recommendations" aria-labelledby="cart-drawer-recommendations">
          <div className="cart-drawer-recommendations-header">
            <h3 id="cart-drawer-recommendations">YOU MAY ALSO LIKE</h3>
            <div>
              <button
                type="button"
                aria-label="Scroll recommendations left"
                disabled={recommendations.length <= 2}
                onClick={() => scrollRecommendations(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Scroll recommendations right"
                disabled={recommendations.length <= 2}
                onClick={() => scrollRecommendations(1)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          </div>
          {recommendationsQuery.isPending ? (
            <p className="cart-drawer-status" role="status">
              Loading recommendations…
            </p>
          ) : recommendationsQuery.isError ? (
            <div className="cart-drawer-recommendation-error" role="alert">
              <span>{recommendationsQuery.error.message}</span>
              <button
                type="button"
                onClick={() => void recommendationsQuery.refetch()}
                disabled={recommendationsQuery.isFetching}
              >
                TRY AGAIN
              </button>
            </div>
          ) : recommendations.length > 0 ? (
            <div className="cart-drawer-recommendation-track" ref={recommendationsRef}>
              {recommendations.map((product) => (
                <CartRecommendationCard
                  key={product._id}
                  product={product}
                  onNavigate={onClose}
                />
              ))}
            </div>
          ) : (
            <p className="cart-drawer-status">No recommendations are available right now.</p>
          )}
        </section>

        <footer className="cart-drawer-footer">
          <Link className="cart-drawer-view-cart" to="/bag" onClick={onClose}>
            VIEW CART
          </Link>
        </footer>
      </motion.aside>
    </motion.div>
  );
}
