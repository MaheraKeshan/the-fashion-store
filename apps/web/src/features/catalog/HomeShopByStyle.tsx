import { useState } from 'react';
import { Link } from 'react-router-dom';

type StoreGender = 'women' | 'men';

interface StyleCard {
  label: string;
  collectionSlug?: string;
  image: string;
  alt: string;
}

const styleCards: Record<StoreGender, StyleCard[]> = {
  women: [
    {
      label: 'New Arrivals',
      collectionSlug: 'new-arrivals',
      image: 'photo-1529139574466-a303027c1d8b',
      alt: "Model wearing a contemporary women's outfit",
    },
    {
      label: 'Everyday Essentials',
      collectionSlug: 'everyday-essentials',
      image: 'photo-1483985988355-763728e1935b',
      alt: 'Women browsing an everyday fashion collection',
    },
    {
      label: 'Best Sellers',
      collectionSlug: 'best-sellers',
      image: 'photo-1534528741775-53994a69daeb',
      alt: 'Inclusive womenswear editorial portrait',
    },
    {
      label: 'Plus Size',
      collectionSlug: 'plus-size',
      image: 'photo-1509631179647-0177331693ae',
      alt: 'Model in a relaxed modern outfit',
    },
  ],
  men: [
    {
      label: 'New Arrivals',
      collectionSlug: 'new-arrivals',
      image: 'photo-1618354691373-d851c5c3a990',
      alt: 'Black crew-neck T-shirt displayed on a hanger',
    },
    {
      label: 'Everyday Essentials',
      collectionSlug: 'everyday-essentials',
      image: 'photo-1500648767791-00dcc994a43e',
      alt: 'Portrait of a man in a relaxed everyday look',
    },
    {
      label: 'Best Sellers',
      collectionSlug: 'best-sellers',
      image: 'photo-1617137968427-85924c800a22',
      alt: 'Man wearing a tailored navy outfit',
    },
    {
      label: 'Shop All Men',
      image: 'photo-1617137968427-85924c800a22',
      alt: 'Man wearing a tailored navy outfit',
    },
  ],
};

const collectionPaths: Record<StoreGender, string> = {
  women: 'womens-wear',
  men: 'mens-wear',
};

export function HomeShopByStyle() {
  const [gender, setGender] = useState<StoreGender>('men');
  const selectedTabId = `home-style-${gender}-tab`;

  return (
    <section className="home-shop-by-style" aria-label="Shop by collection">
      <header className="home-shop-by-style-header">
        <div>
          <p className="eyebrow">FIND YOUR NEXT FAVORITE</p>
          <h2>Shop by collection</h2>
        </div>
        <div className="home-style-tabs" role="tablist" aria-label="Choose a collection">
          {(['men', 'women'] as const).map((item) => (
            <button
              type="button"
              role="tab"
              id={`home-style-${item}-tab`}
              aria-selected={gender === item}
              aria-controls="home-style-panel"
              key={item}
              onClick={() => setGender(item)}
            >
              {item.toUpperCase()}
            </button>
          ))}
        </div>
      </header>
      <div
        className="home-style-grid"
        id="home-style-panel"
        role="tabpanel"
        aria-labelledby={selectedTabId}
      >
        {styleCards[gender].map((card) => (
          <Link
            className="home-style-card"
            key={card.label}
            to={
              card.collectionSlug
                ? `/collections/${collectionPaths[gender]}/${card.collectionSlug}`
                : `/collections/${collectionPaths[gender]}`
            }
          >
            <img
              src={`https://images.unsplash.com/${card.image}?auto=format&fit=crop&w=850&h=1060&q=85`}
              alt={card.alt}
              loading="lazy"
              decoding="async"
            />
            <span className="home-style-card-shade" />
            <span className="home-style-card-label">{card.label}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
