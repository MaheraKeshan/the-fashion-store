import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { fetchProducts, type Product, type ProductGender } from './productApi';

type StoreGender = Exclude<ProductGender, 'unisex'>;

const collectionPaths: Record<StoreGender, string> = {
  women: 'womens-wear',
  men: 'mens-wear',
  kids: 'kids-wear',
};

const editorialImages: Record<StoreGender, { src: string; alt: string }[]> = {
  women: [
    {
      src: 'photo-1529139574466-a303027c1d8b',
      alt: "Model wearing a contemporary women's outfit",
    },
    {
      src: 'photo-1483985988355-763728e1935b',
      alt: 'Women browsing a fashion collection',
    },
    {
      src: 'photo-1534528741775-53994a69daeb',
      alt: 'Portrait from an inclusive fashion editorial',
    },
    {
      src: 'photo-1509631179647-0177331693ae',
      alt: 'Model in a modern everyday look',
    },
  ],
  men: [
    {
      src: 'photo-1617137968427-85924c800a22',
      alt: 'Man wearing a tailored navy outfit',
    },
    {
      src: 'photo-1500648767791-00dcc994a43e',
      alt: 'Portrait of a man in a relaxed everyday look',
    },
    {
      src: 'photo-1618354691373-d851c5c3a990',
      alt: 'Black crew-neck T-shirt displayed on a hanger',
    },
  ],
  kids: [
    {
      src: 'photo-1519238263530-99bdd11df2ea',
      alt: 'Kids enjoying a bright outdoor day',
    },
  ],
};

interface HomeCollectionRailProps {
  gender: StoreGender;
  title: string;
}

export function HomeCollectionRail({ gender, title }: HomeCollectionRailProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ['home-collection-rail', gender],
    queryFn: () => fetchProducts({ gender, limit: 100 }),
  });
  const collectionMap = new Map<string, { slug: string; name: string; products: Product[] }>();

  for (const product of query.data?.data ?? []) {
    for (const collection of product.collections) {
      const current = collectionMap.get(collection.slug);
      if (current) {
        current.products.push(product);
      } else {
        collectionMap.set(collection.slug, {
          slug: collection.slug,
          name: collection.name,
          products: [product],
        });
      }
    }
  }

  const usedImages = new Set<string>();
  const collections = [...collectionMap.values()].map((collection, index) => {
    const representative =
      collection.products.find(
        (product) => product.images[0] && !usedImages.has(product.images[0].url),
      ) ?? collection.products[0];
    const image = representative?.images[0];
    if (image) usedImages.add(image.url);
    const imageIsPlaceholder = image?.url.includes('placehold.co');
    const editorialImage = editorialImages[gender][index % editorialImages[gender].length];
    const imageIsUsable = image && !imageIsPlaceholder;
    return {
      slug: collection.slug,
      name: collection.name,
      imageUrl: imageIsUsable
        ? image.url
        : `https://images.unsplash.com/${editorialImage.src}?auto=format&fit=crop&w=850&h=1060&q=85`,
      imageAlt: imageIsUsable ? image.alt : editorialImage.alt,
    };
  });
  const collectionPath = collectionPaths[gender];
  const railControlsClass =
    collections.length <= 2
      ? 'home-rail-controls home-rail-controls-hidden'
      : collections.length <= 4
        ? 'home-rail-controls home-rail-controls-mobile-only'
        : 'home-rail-controls';

  const scrollRail = (direction: -1 | 1) => {
    const rail = railRef.current;
    if (rail) rail.scrollBy({ left: direction * rail.clientWidth * 0.8, behavior: 'smooth' });
  };

  return (
    <section className="home-collection-rail" aria-label={`${title} categories`}>
      <header className="home-collection-rail-header">
        <div>
          <p className="eyebrow">BUILD YOUR STYLE</p>
          <h2>{title}</h2>
        </div>
        <div className="home-collection-rail-actions">
          <Link to={`/collections/${collectionPath}`} className="home-rail-shop-all">
            SHOP ALL <ArrowRight size={14} aria-hidden="true" />
          </Link>
          <div className={railControlsClass} aria-label={`Scroll ${title} categories`}>
            <button type="button" aria-label={`Previous ${title} categories`} onClick={() => scrollRail(-1)}>
              <ChevronLeft aria-hidden="true" />
            </button>
            <button type="button" aria-label={`Next ${title} categories`} onClick={() => scrollRail(1)}>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      {query.isPending ? (
        <p className="home-rail-message" role="status">
          Loading categories…
        </p>
      ) : query.isError ? (
        <p className="home-rail-message" role="alert">
          {query.error.message}
        </p>
      ) : collections.length > 0 ? (
        <div className="home-collection-track" ref={railRef}>
          {collections.map((collection) => (
            <Link
              className="home-collection-card"
              key={collection.slug}
              to={`/collections/${collectionPath}/${encodeURIComponent(collection.slug)}`}
            >
              <span className="home-collection-card-media">
                {collection.imageUrl ? (
                  <img src={collection.imageUrl} alt={collection.imageAlt} loading="lazy" />
                ) : (
                  <span className="home-collection-card-fallback">THE FASHION STORE</span>
                )}
              </span>
              <span className="home-collection-card-title">{collection.name}</span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="home-rail-message">New categories are on the way.</p>
      )}
    </section>
  );
}
