import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ShoppingBagLink } from '../cart/ShoppingBagLink';
import { ProductCatalog } from './ProductCatalog';
import { fetchProducts, type Product, type ProductGender } from './productApi';

type CollectionDefinition = {
  title: string;
  eyebrow: string;
  description: string;
  heroImage: string;
  gender?: ProductGender;
  isPlusSize?: boolean;
};

const collections: Record<string, CollectionDefinition> = {
  'womens-wear': {
    title: "Women's Wear",
    eyebrow: 'THE WOMEN’S EDIT',
    description:
      'Explore easy-to-wear styles for everyday dressing, from versatile tops to denim staples.',
    heroImage:
      'https://images.unsplash.com/photo-1609377375732-7abb74e435d9?auto=format&fit=crop&w=2200&h=1150&crop=focalpoint&fp-x=0.5&fp-y=0.6&fp-z=1.0&q=85',
    gender: 'women',
  },
  'mens-wear': {
    title: "Men's Wear",
    eyebrow: 'THE MEN’S EDIT',
    description: 'Discover everyday essentials and considered pieces for wherever the day takes you.',
    heroImage:
      'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=2200&q=85',
    gender: 'men',
  },
  'kids-wear': {
    title: "Kids' Wear",
    eyebrow: 'THE LITTLE EDIT',
    description: 'Find comfortable favourites for little moments, play days and everything between.',
    heroImage:
      'https://images.unsplash.com/photo-1519238263530-99bdd11df2ea?auto=format&fit=crop&w=2200&q=85',
    gender: 'kids',
  },
  'plus-size': {
    title: 'Plus Size',
    eyebrow: 'STYLE WITHOUT LIMITS',
    description: 'Explore an inclusive edit selected from the pieces currently available in store.',
    heroImage:
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=2200&q=85',
    isPlusSize: true,
  },
  'new-arrivals': {
    title: 'New Arrivals',
    eyebrow: 'JUST LANDED',
    description: 'Browse the latest additions across the full Fashion Store collection.',
    heroImage:
      'https://images.unsplash.com/photo-1609377375732-7abb74e435d9?auto=format&fit=crop&w=2200&h=1150&crop=focalpoint&fp-x=0.5&fp-y=0.6&fp-z=1.0&q=85',
  },
};

function CollectionContent({
  slug,
  subcategorySlug,
}: {
  slug: string;
  subcategorySlug?: string;
}) {
  const collection = collections[slug];
  const [gender, setGender] = useState(collection?.gender);
  const [isPlusSize, setIsPlusSize] = useState(collection?.isPlusSize ?? false);
  const [searchInput, setSearchInput] = useState('');
  const subcategoryQuery = useQuery({
    queryKey: ['collection-subcategories', slug],
    queryFn: () =>
      fetchProducts({
        gender: collection?.gender,
        isPlusSize: collection?.isPlusSize,
        limit: 100,
      }),
    enabled: Boolean(collection),
  });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  if (!collection) {
    return (
      <main className="collection-page">
        <CollectionHeader />
        <section className="collection-not-found">
          <p className="eyebrow">COLLECTION NOT FOUND</p>
          <h1>We could not find that collection.</h1>
          <Link className="text-link" to="/collections/new-arrivals">
            EXPLORE NEW ARRIVALS
          </Link>
        </section>
      </main>
    );
  }

  const collectionToExclude = collection.isPlusSize
    ? 'plus-size'
    : slug === 'new-arrivals'
      ? 'new-arrivals'
      : undefined;
  const subcollectionMap = new Map<
    string,
    { slug: string; name: string; products: Product[] }
  >();
  for (const product of subcategoryQuery.data?.data ?? []) {
    for (const productCollection of product.collections) {
      if (productCollection.slug === collectionToExclude) {
        continue;
      }
      const subcollection = subcollectionMap.get(productCollection.slug);
      if (subcollection) {
        subcollection.products.push(product);
      } else {
        subcollectionMap.set(productCollection.slug, {
          slug: productCollection.slug,
          name: productCollection.name,
          products: [product],
        });
      }
    }
  }
  const usedImageUrls = new Set<string>();
  const subcollections = [...subcollectionMap.values()].map((subcategory) => {
    const representative =
      subcategory.products.find(
        (product) => product.images[0] && !usedImageUrls.has(product.images[0].url),
      ) ?? subcategory.products[0];
    const image = representative?.images[0];
    if (image) usedImageUrls.add(image.url);
    return { slug: subcategory.slug, name: subcategory.name, image };
  });
  const selectedSubcollection = subcollections.find(
    (subcategory) => subcategory.slug === subcategorySlug,
  );
  const canLoadSubcollection = !subcategorySlug || Boolean(selectedSubcollection);

  return (
    <main className="collection-page">
      <CollectionHeader />
      <nav className="collection-breadcrumb" aria-label="Breadcrumb">
        <Link to="/">HOME</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/collections/${slug}`}>{collection.title.toUpperCase()}</Link>
        {selectedSubcollection && (
          <>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{selectedSubcollection.name.toUpperCase()}</span>
          </>
        )}
      </nav>
      <section className="collection-hero">
        <img src={collection.heroImage} alt="" fetchPriority="high" />
        <div className="collection-hero-shade" />
        <div className="collection-hero-content">
          <p className="eyebrow">{collection.eyebrow}</p>
          <h1>{selectedSubcollection?.name ?? collection.title}</h1>
        </div>
      </section>
      {subcategoryQuery.isError ? (
        <p className="collection-subcategory-error" role="alert">
          {subcategoryQuery.error.message}
        </p>
      ) : subcategoryQuery.isPending ? (
        <p className="collection-subcategory-status" role="status">
          Loading categories…
        </p>
      ) : subcollections.length > 0 ? (
        <section className="collection-subcategories" aria-labelledby="shop-by-category">
          <div className="collection-section-heading">
            <h2 id="shop-by-category">SHOP BY CATEGORY</h2>
            <span aria-hidden="true">{String(subcollections.length).padStart(2, '0')} EDITS</span>
          </div>
          <div className="collection-subcategory-grid">
            {subcollections.map((subcategory) => (
              <Link
                className="collection-subcategory-card"
                key={subcategory.slug}
                to={`/collections/${slug}/${encodeURIComponent(subcategory.slug)}`}
              >
                {subcategory.image ? (
                  <img src={subcategory.image.url} alt={subcategory.image.alt} loading="lazy" />
                ) : (
                  <span className="collection-subcategory-fallback">THE FASHION STORE</span>
                )}
                <span className="collection-subcategory-overlay" />
                <span className="collection-subcategory-label">{subcategory.name}</span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
      <section className="collection-description">
        <p className="eyebrow">THE FASHION STORE · COLOMBO</p>
        <h2>{selectedSubcollection?.name ?? collection.title}</h2>
        <p>{collection.description}</p>
      </section>
      {subcategorySlug && subcategoryQuery.isError ? (
        <div className="collection-subcategory-error" role="alert">
          <p>{subcategoryQuery.error.message}</p>
          <button
            className="text-link"
            type="button"
            onClick={() => void subcategoryQuery.refetch()}
          >
            TRY AGAIN
          </button>
        </div>
      ) : subcategorySlug && subcategoryQuery.isSuccess && !selectedSubcollection ? (
        <section className="collection-not-found">
          <p className="eyebrow">CATEGORY NOT FOUND</p>
          <h2>We could not find that category.</h2>
          <Link className="text-link" to={`/collections/${slug}`}>
            RETURN TO {collection.title.toUpperCase()}
          </Link>
        </section>
      ) : (
        <section className="collection-products" aria-label={`${collection.title} products`}>
          <ProductCatalog
            key={`${slug}:${subcategorySlug ?? ''}`}
            gender={gender}
            isPlusSize={isPlusSize}
            collectionSlug={selectedSubcollection?.slug}
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            onGenderChange={setGender}
            onPlusSizeChange={setIsPlusSize}
            showGenderFilters={false}
            showGenderFilterInSidebar={slug === 'new-arrivals'}
            layout="collection"
            enabled={!subcategorySlug || (subcategoryQuery.isSuccess && canLoadSubcollection)}
          />
        </section>
      )}
    </main>
  );
}

function CollectionHeader() {
  return (
    <header className="product-detail-header collection-header">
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
  );
}

export function CollectionPage() {
  const { slug, subcategorySlug } = useParams();
  return (
    <CollectionContent
      key={`${slug ?? ''}:${subcategorySlug ?? ''}`}
      slug={slug ?? ''}
      subcategorySlug={subcategorySlug}
    />
  );
}
