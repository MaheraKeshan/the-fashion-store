import { useEffect, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  fetchProducts,
  type Product,
  type ProductGender,
  type ProductSort,
} from './productApi';
import { WishlistButton } from '../wishlist/WishlistButton';
import { getColorSwatch } from './productColors';

interface ProductCatalogProps {
  gender?: ProductGender;
  isPlusSize: boolean;
  collectionSlug?: string;
  categoryId?: string;
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  onGenderChange?: (gender?: ProductGender) => void;
  onPlusSizeChange?: (isPlusSize: boolean) => void;
  showGenderFilters?: boolean;
  showGenderFilterInSidebar?: boolean;
  layout?: 'inline' | 'collection' | 'carousel';
  carouselTitle?: string;
  carouselLink?: string;
  enabled?: boolean;
}

const genders: { label: string; value?: ProductGender }[] = [
  { label: 'ALL', value: undefined },
  { label: 'WOMEN', value: 'women' },
  { label: 'MEN', value: 'men' },
  { label: 'KIDS', value: 'kids' },
];

const sidebarGenders: { label: string; value: ProductGender | '' }[] = [
  { label: 'ALL', value: '' },
  { label: 'WOMEN', value: 'women' },
  { label: 'MEN', value: 'men' },
  { label: 'KIDS', value: 'kids' },
  { label: 'UNISEX', value: 'unisex' },
];

const priceFormatter = new Intl.NumberFormat('en-LK', {
  style: 'currency',
  currency: 'LKR',
  maximumFractionDigits: 0,
});

function ProductCard({
  product,
  showCarouselDetails = false,
}: {
  product: Product;
  showCarouselDetails?: boolean;
}) {
  const image = product.images[0];
  const colors = [...new Set(product.variants.map((variant) => variant.color))];
  const availableSizes = [
    ...new Set(
      product.variants
        .filter((variant) => variant.isActive && variant.stockQuantity > 0)
        .map((variant) => variant.size),
    ),
  ];
  const isAvailable = availableSizes.length > 0;
  const startingVariant = product.variants.reduce((lowest, variant) =>
    variant.price < lowest.price ? variant : lowest,
  );
  const isPlusSize = product.collections.some((collection) => collection.slug === 'plus-size');

  return (
    <article className="product-card">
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
            <div className="product-image-fallback" aria-hidden="true">
              THE FASHION STORE
            </div>
          )}
        </Link>
        {showCarouselDetails && <span className="product-label product-label-new">NEW</span>}
        {isPlusSize && !showCarouselDetails && <span className="product-label">PLUS SIZE</span>}
        {!isAvailable && <span className="product-label product-label-muted">SOLD OUT</span>}
        <WishlistButton
          slug={product.slug}
          name={product.name}
          className="product-wishlist-button"
        />
      </div>
      {showCarouselDetails ? (
        <div className="product-card-info product-card-info-carousel">
          {colors.length > 0 && (
            <div
              className="product-color-swatches"
              role="img"
              aria-label={`Available colors: ${colors.join(', ')}`}
            >
              {colors.map((color) => (
                <span
                  className="product-color-swatch"
                  key={color}
                  style={{ backgroundColor: getColorSwatch(color) }}
                  aria-hidden="true"
                />
              ))}
            </div>
          )}
          <h3>
            <Link to={`/products/${encodeURIComponent(product.slug)}`}>{product.name}</Link>
          </h3>
          <p className="product-carousel-color">{startingVariant.color}</p>
          <p className="product-carousel-price">{priceFormatter.format(startingVariant.price)}</p>
        </div>
      ) : (
        <div className="product-card-info">
          <div className="product-name-row">
            <h3>
              <Link to={`/products/${encodeURIComponent(product.slug)}`}>{product.name}</Link>
            </h3>
            <span>From {priceFormatter.format(startingVariant.price)}</span>
          </div>
          {startingVariant.compareAtPrice !== undefined &&
            startingVariant.compareAtPrice > startingVariant.price && (
              <p className="product-compare-price">
                <span className="sr-only">Was </span>
                {priceFormatter.format(startingVariant.compareAtPrice)}
              </p>
            )}
          <p className="product-description">{product.description}</p>
          {isAvailable && <p className="product-sizes">Sizes {availableSizes.join(' · ')}</p>}
        </div>
      )}
    </article>
  );
}

export function ProductCatalog({
  gender,
  isPlusSize,
  collectionSlug,
  categoryId,
  searchInput,
  onSearchInputChange,
  onGenderChange,
  onPlusSizeChange,
  showGenderFilters = true,
  showGenderFilterInSidebar = false,
  layout = 'inline',
  carouselTitle = 'Latest arrivals',
  carouselLink,
  enabled = true,
}: ProductCatalogProps) {
  const [search, setSearch] = useState('');
  const [size, setSize] = useState('');
  const [color, setColor] = useState('');
  const [minPriceInput, setMinPriceInput] = useState('');
  const [maxPriceInput, setMaxPriceInput] = useState('');
  const [sort, setSort] = useState<ProductSort>('newest');
  const [inStockOnly, setInStockOnly] = useState(false);
  const productCarouselRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(timeoutId);
  }, [searchInput]);

  const minPrice = minPriceInput.trim() ? Number(minPriceInput) : undefined;
  const maxPrice = maxPriceInput.trim() ? Number(maxPriceInput) : undefined;
  const invalidMinPrice =
    minPrice !== undefined && (!Number.isSafeInteger(minPrice) || minPrice < 0);
  const invalidMaxPrice =
    maxPrice !== undefined && (!Number.isSafeInteger(maxPrice) || maxPrice < 0);
  const filterError = invalidMinPrice
    ? 'Enter a valid minimum price in whole LKR.'
    : invalidMaxPrice
      ? 'Enter a valid maximum price in whole LKR.'
      : minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice
        ? 'Minimum price must not exceed maximum price.'
        : undefined;

  const query = useInfiniteQuery({
    queryKey: [
      'products',
      gender,
      isPlusSize,
      collectionSlug,
      categoryId,
      search,
      size,
      color,
      minPrice,
      maxPrice,
      sort,
    ],
    queryFn: ({ pageParam }) =>
      fetchProducts(
        {
          gender,
          isPlusSize,
          collectionSlug,
          categoryId,
          search,
          size: size.trim() || undefined,
          color: color.trim() || undefined,
          minPrice,
          maxPrice,
          sort,
        },
        pageParam,
      ),
    initialPageParam: 1,
    getNextPageParam: (lastPage) =>
      lastPage.pagination.page < lastPage.pagination.totalPages
        ? lastPage.pagination.page + 1
        : undefined,
    placeholderData: (previousData) => previousData,
    enabled: !filterError && enabled,
  });
  const products = query.data?.pages.flatMap((page) => page.data) ?? [];
  const visibleProducts = inStockOnly
    ? products.filter((product) =>
        product.variants.some((variant) => variant.isActive && variant.stockQuantity > 0),
      )
    : products;
  const total = query.data?.pages[0]?.pagination.total ?? 0;
  const resultCount = inStockOnly ? visibleProducts.length : total;
  const clearFilters = () => {
    onSearchInputChange('');
    setSize('');
    setColor('');
    setMinPriceInput('');
    setMaxPriceInput('');
    setSort('newest');
    setInStockOnly(false);
    onGenderChange?.(showGenderFilters || showGenderFilterInSidebar ? undefined : gender);
    onPlusSizeChange?.(showGenderFilters ? false : isPlusSize);
  };
  const setSortValue = (value: string) => {
    if (value === 'newest' || value === 'price-asc' || value === 'price-desc') {
      setSort(value);
    }
  };
  const sortControl = (
    <label className={layout === 'collection' ? 'collection-sort-control' : undefined}>
      <span>SORT BY</span>
      <select value={sort} onChange={(event) => setSortValue(event.target.value)}>
        <option value="newest">Newest</option>
        <option value="price-asc">Price: low to high</option>
        <option value="price-desc">Price: high to low</option>
      </select>
    </label>
  );
  const loadMoreButton = query.hasNextPage && !query.isPlaceholderData && (
    <button
      className="catalog-load-more"
      type="button"
      disabled={query.isFetching}
      onClick={() => void query.fetchNextPage()}
    >
      {query.isFetchingNextPage ? 'LOADING…' : 'LOAD MORE'}
    </button>
  );
  const scrollProductCarousel = (direction: -1 | 1) => {
    const carousel = productCarouselRef.current;
    if (carousel) {
      carousel.scrollBy({ left: direction * carousel.clientWidth * 0.8, behavior: 'smooth' });
    }
  };
  const resultContent = filterError ? (
    <p className="catalog-filter-error" role="alert">
      {filterError}
    </p>
  ) : query.isPending ? (
    <p className="catalog-message" role="status">
      Loading the collection…
    </p>
  ) : query.isError && !query.data ? (
    <div className="catalog-message catalog-error" role="alert">
      <p>{query.error.message || 'The collection could not be loaded.'}</p>
      <button className="text-link" type="button" onClick={() => void query.refetch()}>
        TRY AGAIN
      </button>
    </div>
  ) : visibleProducts.length === 0 ? (
    <div className="catalog-message">
      <p>
        {inStockOnly && products.length > 0
          ? 'No in-stock pieces are visible in this part of the collection.'
          : 'No pieces match your search just yet.'}
      </p>
      <button className="text-link" type="button" onClick={clearFilters}>
        CLEAR FILTERS
      </button>
      {loadMoreButton}
    </div>
  ) : (
    <>
      {layout === 'inline' && (
        <p className="catalog-result-count" aria-live="polite">
          {query.isFetching
            ? 'Updating collection…'
            : `${visibleProducts.length} ${visibleProducts.length === 1 ? 'piece' : 'pieces'}${resultCount > visibleProducts.length ? ` of ${resultCount}` : ''}`}
        </p>
      )}
      {query.isError && query.data && (
        <p className="catalog-error" role="alert">
          {query.error.message}
        </p>
      )}
      <div
        className={`product-grid${layout === 'carousel' ? ' product-carousel-track' : ''}`}
        ref={layout === 'carousel' ? productCarouselRef : undefined}
      >
        {visibleProducts.map((product) => (
          <ProductCard
            key={product._id}
            product={product}
            showCarouselDetails={layout === 'carousel'}
          />
        ))}
      </div>
      {loadMoreButton}
    </>
  );

  return (
    <div className={`catalog${layout === 'collection' ? ' catalog-collection-layout' : ''}`}>
      {showGenderFilters && (
        <div className="catalog-toolbar">
          <div className="catalog-filters" role="group" aria-label="Filter products by gender">
            {genders.map((item) => (
              <button
                className={`filter-button ${gender === item.value && !isPlusSize ? 'filter-button-active' : ''}`}
                type="button"
                key={item.label}
                aria-pressed={gender === item.value && !isPlusSize}
                onClick={() => {
                  onGenderChange?.(item.value);
                  onPlusSizeChange?.(false);
                }}
              >
                {item.label}
              </button>
            ))}
            <button
              className={`filter-button ${isPlusSize ? 'filter-button-active' : ''}`}
              type="button"
              aria-pressed={isPlusSize}
              onClick={() => {
                onGenderChange?.(undefined);
                onPlusSizeChange?.(!isPlusSize);
              }}
            >
              PLUS SIZE
            </button>
          </div>
        </div>
      )}
      {layout === 'carousel' ? (
        <div className="home-product-carousel">
          <div className="home-product-carousel-toolbar">
            <h2 id="new-arrivals-heading">{carouselTitle}</h2>
            <div className="home-product-carousel-actions">
              {carouselLink && (
                <Link className="home-product-carousel-link" to={carouselLink}>
                  SHOP ALL <ArrowRight size={14} aria-hidden="true" />
                </Link>
              )}
              <div className="home-rail-controls" aria-label="Scroll new arrivals">
                <button
                  type="button"
                  aria-label="Previous new arrivals"
                  onClick={() => scrollProductCarousel(-1)}
                >
                  <ChevronLeft aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Next new arrivals"
                  onClick={() => scrollProductCarousel(1)}
                >
                  <ChevronRight aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
          {resultContent}
        </div>
      ) : layout === 'collection' ? (
        <div className="collection-catalog-layout">
          <aside className="collection-filter-sidebar" aria-label="Filter products">
            <details className="collection-filter-group">
              <summary>AVAILABILITY</summary>
              <label className="collection-filter-choice">
                <input
                  type="checkbox"
                  checked={inStockOnly}
                  onChange={(event) => setInStockOnly(event.target.checked)}
                />
                <span>In stock</span>
              </label>
            </details>
            <details className="collection-filter-group">
              <summary>PRICE</summary>
              <div className="collection-price-fields">
                <label>
                  <span>MIN LKR</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={minPriceInput}
                    onChange={(event) => setMinPriceInput(event.target.value)}
                    placeholder="0"
                  />
                </label>
                <label>
                  <span>MAX LKR</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={maxPriceInput}
                    onChange={(event) => setMaxPriceInput(event.target.value)}
                    placeholder="No limit"
                  />
                </label>
              </div>
            </details>
            <details className="collection-filter-group">
              <summary>SIZE</summary>
              <input
                type="text"
                value={size}
                onChange={(event) => setSize(event.target.value)}
                placeholder="Any size"
                maxLength={30}
                aria-label="Filter by size"
              />
            </details>
            <details className="collection-filter-group">
              <summary>COLOR</summary>
              <input
                type="text"
                value={color}
                onChange={(event) => setColor(event.target.value)}
                placeholder="Any color"
                maxLength={50}
                aria-label="Filter by color"
              />
            </details>
            {showGenderFilterInSidebar && (
              <details className="collection-filter-group">
                <summary>GENDER</summary>
                <select
                  value={gender ?? ''}
                  aria-label="Filter by gender"
                  onChange={(event) => {
                    const selected = sidebarGenders.find(
                      (option) => option.value === event.target.value,
                    );
                    if (selected) onGenderChange?.(selected.value || undefined);
                  }}
                >
                  {sidebarGenders.map((option) => (
                    <option value={option.value} key={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </details>
            )}
            <button className="catalog-clear-filters" type="button" onClick={clearFilters}>
              CLEAR ALL
            </button>
          </aside>
          <section className="collection-product-area" aria-label="Products">
            <div className="collection-results-toolbar">
              <p className="catalog-result-count" aria-live="polite">
                {query.isPending
                  ? 'Loading the collection…'
                  : query.isFetching
                    ? 'Updating collection…'
                    : `${visibleProducts.length} ${visibleProducts.length === 1 ? 'piece' : 'pieces'}${!inStockOnly && total > visibleProducts.length ? ` of ${total}` : ''}`}
              </p>
              {sortControl}
            </div>
            {resultContent}
          </section>
        </div>
      ) : (
        <>
          <div className="catalog-refinements">
            <label>
              <span>SIZE</span>
              <input
                type="text"
                value={size}
                onChange={(event) => setSize(event.target.value)}
                placeholder="Any size"
                maxLength={30}
              />
            </label>
            <label>
              <span>COLOUR</span>
              <input
                type="text"
                value={color}
                onChange={(event) => setColor(event.target.value)}
                placeholder="Any colour"
                maxLength={50}
              />
            </label>
            <label>
              <span>MIN LKR</span>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={minPriceInput}
                onChange={(event) => setMinPriceInput(event.target.value)}
                placeholder="0"
              />
            </label>
            <label>
              <span>MAX LKR</span>
              <input
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={maxPriceInput}
                onChange={(event) => setMaxPriceInput(event.target.value)}
                placeholder="No limit"
              />
            </label>
            {sortControl}
            <button className="catalog-clear-filters" type="button" onClick={clearFilters}>
              CLEAR ALL
            </button>
          </div>
          {resultContent}
        </>
      )}
    </div>
  );
}
