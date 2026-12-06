import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ShoppingBagLink } from '../cart/ShoppingBagLink';
import { useCartStore } from '../cart/cartStore';
import { fetchProductBySlug, fetchProducts } from './productApi';
import { WishlistButton } from '../wishlist/WishlistButton';

const priceFormatter = new Intl.NumberFormat('en-LK', {
  style: 'currency',
  currency: 'LKR',
  maximumFractionDigits: 0,
});

function getColorSwatch(color: string) {
  const normalizedColor = color.toLowerCase();
  if (normalizedColor.includes('blue') || normalizedColor.includes('wash')) return '#536f8b';
  if (normalizedColor.includes('black') || normalizedColor.includes('charcoal')) return '#292521';
  if (normalizedColor.includes('white') || normalizedColor.includes('cream')) return '#f2eee5';
  if (normalizedColor.includes('green')) return '#687a59';
  if (normalizedColor.includes('red') || normalizedColor.includes('burgundy')) return '#8f5149';
  if (normalizedColor.includes('gray') || normalizedColor.includes('grey')) return '#858585';
  return '#c8bba8';
}

export function ProductDetailPage() {
  const { slug } = useParams();
  const [selectedVariantId, setSelectedVariantId] = useState<string>();
  const [addedToBag, setAddedToBag] = useState(false);
  const addItem = useCartStore((state) => state.addItem);
  const cartItems = useCartStore((state) => state.items);
  const productQuery = useQuery({
    queryKey: ['product', slug],
    queryFn: () => fetchProductBySlug(slug ?? ''),
    enabled: Boolean(slug),
  });
  const relatedProductsQuery = useQuery({
    queryKey: ['related-products', productQuery.data?._id],
    queryFn: () => fetchProducts({ gender: productQuery.data?.gender }),
    enabled: Boolean(productQuery.data),
  });

  if (productQuery.isPending) {
    return (
      <main className="product-detail-page">
        <p className="catalog-message" role="status">
          Loading product details…
        </p>
      </main>
    );
  }

  if (productQuery.isError) {
    return (
      <main className="product-detail-page">
        <div className="product-detail-message" role="alert">
          <p>{productQuery.error.message}</p>
          <button
            className="text-link"
            type="button"
            onClick={() => void productQuery.refetch()}
            disabled={productQuery.isFetching}
          >
            {productQuery.isFetching ? 'LOADING…' : 'TRY AGAIN'}
          </button>
          <Link className="text-link" to="/">
            RETURN TO THE COLLECTION
          </Link>
        </div>
      </main>
    );
  }

  const product = productQuery.data;
  const selectedVariant =
    product.variants.find((variant) => variant._id === selectedVariantId) ??
    product.variants.find((variant) => variant.stockQuantity > 0) ??
    product.variants[0];
  const existingQuantity =
    cartItems.find((item) => item.variantId === selectedVariant._id)?.quantity ?? 0;
  const isPlusSize = product.collections.some((collection) => collection.slug === 'plus-size');
  const colors = [...new Set(product.variants.map((variant) => variant.color))];
  const colorVariants = product.variants.filter((variant) => variant.color === selectedVariant.color);
  const availableSizes = colorVariants
    .filter((variant) => variant.stockQuantity > 0)
    .map((variant) => variant.size);
  const relatedProducts =
    relatedProductsQuery.data?.data.filter((item) => item._id !== product._id).slice(0, 4) ?? [];

  return (
    <main className="product-detail-page">
      <header className="product-detail-header">
        <Link className="wordmark" to="/" aria-label="The Fashion Store home">
          <span>THE FASHION STORE</span>
          <small>BAMBALAPITIYA · COLOMBO</small>
        </Link>
        <nav className="product-detail-nav" aria-label="Collections">
          <Link to="/collections/womens-wear">WOMEN</Link>
          <Link to="/collections/mens-wear">MEN</Link>
          <Link to="/collections/kids-wear">KIDS</Link>
          <Link to="/collections/plus-size">PLUS SIZE</Link>
          <Link to="/collections/new-arrivals">NEW ARRIVALS</Link>
        </nav>
        <ShoppingBagLink />
      </header>

      <nav className="product-breadcrumb" aria-label="Breadcrumb">
        <Link to="/">HOME</Link>
        <span aria-hidden="true">/</span>
        <span>{product.category.name.toUpperCase()}</span>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{product.name.toUpperCase()}</span>
      </nav>

      <section className="product-detail">
        <div className="product-detail-gallery" aria-label={`${product.name} images`}>
          {product.images.length > 0 ? (
            product.images.map((image, index) => (
              <img
                key={`${image.url}-${index}`}
                src={image.url}
                alt={image.alt}
                loading={index === 0 ? 'eager' : 'lazy'}
                decoding="async"
                fetchPriority={index === 0 ? 'high' : 'auto'}
              />
            ))
          ) : (
            <div className="product-image-fallback">THE FASHION STORE</div>
          )}
        </div>

        <div className="product-detail-info">
          <p className="eyebrow">{product.category.name.toUpperCase()}</p>
          <div className="product-detail-title-row">
            <h1>{product.name}</h1>
            <WishlistButton slug={product.slug} name={product.name} className="detail-wishlist-button" />
          </div>
          {product.brand && <p className="product-detail-brand">{product.brand}</p>}
          <p className="product-detail-price">{priceFormatter.format(selectedVariant.price)}</p>
          {selectedVariant.compareAtPrice !== undefined &&
            selectedVariant.compareAtPrice > selectedVariant.price && (
              <p className="product-detail-compare">
                <span className="sr-only">Was </span>
                {priceFormatter.format(selectedVariant.compareAtPrice)}
              </p>
            )}
          {isPlusSize && <span className="product-detail-label">PLUS SIZE</span>}
          <div className="product-option-group">
            <div className="product-option-heading">
              <span>COLOR</span>
              <strong>{selectedVariant.color}</strong>
            </div>
            <div className="color-options">
              {colors.map((color) => (
                <button
                  key={color}
                  className={`color-option ${color === selectedVariant.color ? 'color-option-selected' : ''}`}
                  type="button"
                  aria-label={`Select ${color} color`}
                  aria-pressed={color === selectedVariant.color}
                  onClick={() => {
                    const nextVariant =
                      product.variants.find(
                        (variant) => variant.color === color && variant.stockQuantity > 0,
                      ) ?? product.variants.find((variant) => variant.color === color);
                    if (nextVariant) {
                      setSelectedVariantId(nextVariant._id);
                      setAddedToBag(false);
                    }
                  }}
                >
                  <span
                    className="color-option-swatch"
                    style={{ backgroundColor: getColorSwatch(color) }}
                    aria-hidden="true"
                  />
                  <span>{color}</span>
                </button>
              ))}
            </div>
          </div>

          <fieldset className="variant-picker">
            <legend>
              SELECT SIZE <span>({selectedVariant.size})</span>
            </legend>
            <div className="size-options">
              {colorVariants.map((variant) => (
                <button
                  key={variant._id}
                  className={`size-option ${selectedVariant._id === variant._id ? 'size-option-selected' : ''}`}
                  type="button"
                  aria-pressed={selectedVariant._id === variant._id}
                  disabled={variant.stockQuantity === 0}
                  onClick={() => {
                    setSelectedVariantId(variant._id);
                    setAddedToBag(false);
                  }}
                >
                  {variant.size}
                  {variant.stockQuantity === 0 && <span className="sr-only">, sold out</span>}
                </button>
              ))}
            </div>
          </fieldset>

          <p
            className={`product-stock ${selectedVariant.stockQuantity > 0 ? 'product-stock-available' : ''}`}
            role="status"
          >
            {selectedVariant.stockQuantity > 0 ? 'Available' : 'Currently out of stock'}
          </p>
          <button
            className="cart-add-button"
            type="button"
            disabled={
              selectedVariant.stockQuantity === 0 ||
              existingQuantity >= Math.min(selectedVariant.stockQuantity, 99)
            }
            onClick={() => {
              addItem(selectedVariant._id);
              setAddedToBag(true);
            }}
          >
            {selectedVariant.stockQuantity === 0
              ? 'OUT OF STOCK'
              : existingQuantity >= Math.min(selectedVariant.stockQuantity, 99)
                ? 'MAXIMUM AVAILABLE IN BAG'
                : 'ADD TO BAG'}
          </button>
          {addedToBag && (
            <p className="cart-added-message" role="status">
              Added to your bag.
            </p>
          )}
          <div className="product-detail-accordions">
            <details className="product-detail-accordion">
              <summary>PRODUCT DETAILS</summary>
              <div>
                <p>{product.description}</p>
                {product.tags.length > 0 && <p>{product.tags.join(' · ')}</p>}
              </div>
            </details>
            <details className="product-detail-accordion">
              <summary>SIZE & AVAILABILITY</summary>
              <p>
                Available sizes in {selectedVariant.color}:{' '}
                {availableSizes.length > 0 ? availableSizes.join(', ') : 'Currently unavailable'}
              </p>
            </details>
          </div>
        </div>
      </section>

      <section className="related-products" aria-labelledby="related-products-heading">
        <div className="related-products-heading">
          <p className="eyebrow">THE EVERYDAY EDIT</p>
          <h2 id="related-products-heading">YOU MAY ALSO LIKE</h2>
        </div>
        {relatedProductsQuery.isPending ? (
          <p className="related-products-message" role="status">
            Finding more pieces for you…
          </p>
        ) : relatedProductsQuery.isError ? (
          <p className="related-products-message" role="alert">
            {relatedProductsQuery.error.message}
          </p>
        ) : relatedProducts.length > 0 ? (
          <div className="related-product-grid">
            {relatedProducts.map((relatedProduct) => {
              const image = relatedProduct.images[0];
              const startingVariant = relatedProduct.variants.reduce((lowest, variant) =>
                variant.price < lowest.price ? variant : lowest,
              );

              return (
                <article className="related-product-card" key={relatedProduct._id}>
                  <Link
                    className="related-product-image"
                    to={`/products/${encodeURIComponent(relatedProduct.slug)}`}
                  >
                    {image ? (
                      <img src={image.url} alt={image.alt} loading="lazy" decoding="async" />
                    ) : (
                      <span>THE FASHION STORE</span>
                    )}
                  </Link>
                  <div className="related-product-details">
                    <Link to={`/products/${encodeURIComponent(relatedProduct.slug)}`}>
                      {relatedProduct.name}
                    </Link>
                    <span>From {priceFormatter.format(startingVariant.price)}</span>
                  </div>
                </article>
              );
            })}
          </div>
        ) : null}
      </section>
    </main>
  );
}
