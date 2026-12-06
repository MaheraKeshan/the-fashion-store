import { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fetchProductBySlug, ProductApiError, type Product } from '../catalog/productApi';
import { WishlistButton } from './WishlistButton';
import { useWishlistStore } from './wishlistStore';
import { ShoppingBagLink } from '../cart/ShoppingBagLink';

const priceFormatter = new Intl.NumberFormat('en-LK', {
  style: 'currency',
  currency: 'LKR',
  maximumFractionDigits: 0,
});

export function WishlistPage() {
  const slugs = useWishlistStore((state) => state.slugs);
  const remove = useWishlistStore((state) => state.remove);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [unavailableSlugs, setUnavailableSlugs] = useState<string[]>([]);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    setUnavailableSlugs([]);

    const loadProducts = async () => {
      const results = new Array<Product | undefined>(slugs.length);
      const missing: string[] = [];
      let firstError = '';
      let nextIndex = 0;

      await Promise.all(
        Array.from({ length: Math.min(5, slugs.length) }, async () => {
          while (nextIndex < slugs.length) {
            const index = nextIndex++;
            const slug = slugs[index];
            try {
              results[index] = await fetchProductBySlug(slug);
            } catch (cause) {
              if (cause instanceof ProductApiError && cause.status === 404) {
                missing.push(slug);
              } else if (!firstError) {
                firstError =
                  cause instanceof Error ? cause.message : 'Unable to load your saved pieces.';
              }
            }
          }
        }),
      );

      if (active) {
        setProducts(results.filter((product): product is Product => Boolean(product)));
        setUnavailableSlugs(missing);
        setLoadError(firstError);
        setLoading(false);
      }
    };

    void loadProducts();

    return () => {
      active = false;
    };
  }, [slugs, retryCount]);

  const removeUnavailable = () => {
    unavailableSlugs.forEach(remove);
  };

  return (
    <main className="wishlist-page">
      <header className="wishlist-header">
        <Link className="product-detail-back" to="/">
          ← CONTINUE SHOPPING
        </Link>
        <Link className="wordmark" to="/" aria-label="The Fashion Store home">
          <span>THE FASHION STORE</span>
          <small>BAMBALAPITIYA · COLOMBO</small>
        </Link>
        <div className="wishlist-header-actions">
          <Heart aria-hidden="true" />
          <ShoppingBagLink />
        </div>
      </header>

      <section className="wishlist-content">
        <p className="eyebrow">YOUR SAVED EDIT</p>
        <h1>Wishlist</h1>
        {loading ? (
          <p className="catalog-message" role="status">
            Loading your saved pieces…
          </p>
        ) : (
          <>
            {loadError && (
              <div className="wishlist-load-error" role="alert">
                <p>{loadError} Your saved pieces are still in your wishlist.</p>
                <button type="button" onClick={() => setRetryCount((count) => count + 1)}>
                  TRY AGAIN
                </button>
              </div>
            )}
            {unavailableSlugs.length > 0 && (
              <div className="wishlist-unavailable-note" role="status">
                <p>
                  {unavailableSlugs.length === 1
                    ? 'One saved piece is no longer available.'
                    : `${unavailableSlugs.length} saved pieces are no longer available.`}
                </p>
                <button type="button" onClick={removeUnavailable}>
                  REMOVE UNAVAILABLE PIECES
                </button>
              </div>
            )}
            {slugs.length === 0 ? (
              <div className="wishlist-empty">
                <p>No pieces are saved yet.</p>
                <Link className="text-link" to="/">
                  EXPLORE THE COLLECTION
                </Link>
              </div>
            ) : products.length > 0 ? (
              <div className="product-grid">
                {products.map((product) => {
                  const startingVariant = product.variants.reduce((lowest, variant) =>
                    variant.price < lowest.price ? variant : lowest,
                  );
                  const image = product.images[0];
                  return (
                    <article className="product-card" key={product._id}>
                      <div className="product-image-wrap">
                        <Link
                          to={`/products/${encodeURIComponent(product.slug)}`}
                          aria-label={`View ${product.name}`}
                        >
                          {image ? (
                            <img
                              className="product-image"
                              src={image.url}
                              alt={image.alt}
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div className="product-image-fallback">THE FASHION STORE</div>
                          )}
                        </Link>
                        <WishlistButton
                          slug={product.slug}
                          name={product.name}
                          className="product-wishlist-button"
                        />
                      </div>
                      <div className="product-card-info">
                        <div className="product-name-row">
                          <h3>
                            <Link to={`/products/${encodeURIComponent(product.slug)}`}>
                              {product.name}
                            </Link>
                          </h3>
                          <span>From {priceFormatter.format(startingVariant.price)}</span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : !loadError && unavailableSlugs.length === 0 ? (
              <div className="wishlist-empty">
                <p>No pieces are saved yet.</p>
                <Link className="text-link" to="/">
                  EXPLORE THE COLLECTION
                </Link>
              </div>
            ) : null}
          </>
        )}
      </section>
    </main>
  );
}
