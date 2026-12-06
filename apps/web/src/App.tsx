import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Heart,
  Menu,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { Route, Routes, Link, useLocation, useNavigate } from 'react-router-dom';
import { ProductCatalog } from './features/catalog/ProductCatalog';
import { CollectionPage } from './features/catalog/CollectionPage';
import { ProductDetailPage } from './features/catalog/ProductDetailPage';
import { HomeCollectionRail } from './features/catalog/HomeCollectionRail';
import { HomeShopByStyle } from './features/catalog/HomeShopByStyle';
import { CartPage } from './features/cart/CartPage';
import { ShoppingBagLink } from './features/cart/ShoppingBagLink';
import { CheckoutPage } from './features/checkout/CheckoutPage';
import { OrderTrackingPage } from './features/checkout/OrderTrackingPage';
import { AdminDeliveryPage } from './features/checkout/AdminDeliveryPage';
import { AdminOrdersPage } from './features/checkout/AdminOrdersPage';
import { AdminRouteGuard } from './features/admin/AdminAuth';
import { AdminLoginPage } from './features/admin/AdminLoginPage';
import { API_URL } from './features/catalog/productApi';
import { WishlistPage } from './features/wishlist/WishlistPage';
import { AccountPage } from './features/account/AccountPage';
import { AccountPopover } from './features/account/AccountPopover';
import {
  CustomerSessionProvider,
  useCustomerSession,
} from './features/account/customerSessionContext';
import { CustomerSavedItemsSync } from './features/account/CustomerSavedItemsSync';

type ApiHealth = {
  status: string;
  service: string;
  database: string;
};

function HomePage() {
  const navigate = useNavigate();
  const { session, sessionError } = useCustomerSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountPopoverOpen, setAccountPopoverOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [apiStatus, setApiStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [dbStatus, setDbStatus] = useState('Checking');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchDialogRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const updateHeader = () => setHeaderScrolled(window.scrollY > 64);
    updateHeader();
    window.addEventListener('scroll', updateHeader, { passive: true });
    return () => window.removeEventListener('scroll', updateHeader);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    searchInputRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSearchOpen(false);
        return;
      }

      if (event.key !== 'Tab') return;
      const focusableElements = searchDialogRef.current?.querySelectorAll<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), a[href]',
      );
      if (!focusableElements?.length) return;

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
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      searchTriggerRef.current?.focus();
    };
  }, [searchOpen]);

  useEffect(() => {
    if (!accountPopoverOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!accountMenuRef.current?.contains(event.target)) setAccountPopoverOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountPopoverOpen(false);
        accountTriggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [accountPopoverOpen]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let active = true;
    fetch(`${API_URL}/health`)
      .then(async (response) => {
        if (!response.ok) throw new Error('API unavailable');
        return (await response.json()) as ApiHealth;
      })
      .then((data) => {
        if (!active) return;
        setApiStatus('online');
        setDbStatus(data.database);
      })
      .catch(() => {
        if (active) setApiStatus('offline');
      });
    return () => {
      active = false;
    };
  }, []);

  const submitSearch = () => {
    setSearchInput((value) => value.trim());
    setSearchOpen(false);
    window.requestAnimationFrame(() => {
      document.getElementById('new-arrivals')?.scrollIntoView({ behavior: 'smooth' });
    });
  };

  return (
    <main>
      <header className={`site-header home-site-header${headerScrolled ? ' is-scrolled' : ''}`}>
        <button
          className="icon-button mobile-menu"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="primary-navigation"
          onClick={() => {
            setAccountPopoverOpen(false);
            setMenuOpen(!menuOpen);
          }}
        >
          {menuOpen ? <X /> : <Menu />}
        </button>
        <Link className="wordmark" to="/" aria-label="The Fashion Store home">
          <span>THE FASHION STORE</span>
          <small>BAMBALAPITIYA · COLOMBO</small>
        </Link>
        <nav
          className={`nav-left ${menuOpen ? 'nav-open' : ''}`}
          id="primary-navigation"
          aria-label="Collections"
        >
          <Link to="/collections/womens-wear" onClick={() => setMenuOpen(false)}>
            WOMEN
          </Link>
          <Link to="/collections/mens-wear" onClick={() => setMenuOpen(false)}>
            MEN
          </Link>
          <Link to="/collections/kids-wear" onClick={() => setMenuOpen(false)}>
            KIDS
          </Link>
          <Link to="/collections/plus-size" onClick={() => setMenuOpen(false)}>
            PLUS SIZE
          </Link>
          <Link to="/collections/new-arrivals" onClick={() => setMenuOpen(false)}>
            NEW ARRIVALS
          </Link>
          <Link className="mobile-nav-link" to="/account" onClick={() => setMenuOpen(false)}>
            MY ACCOUNT
          </Link>
          <Link className="mobile-nav-link" to="/track-order" onClick={() => setMenuOpen(false)}>
            TRACK AN ORDER
          </Link>
        </nav>
        <div className="nav-right">
          <button
            ref={searchTriggerRef}
            className="icon-button"
            aria-label="Search products"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            aria-controls="product-search-dialog"
            onClick={() => {
              setMenuOpen(false);
              setAccountPopoverOpen(false);
              setSearchOpen(true);
            }}
          >
            <Search />
          </button>
          <div className="account-menu" ref={accountMenuRef}>
            <button
              ref={accountTriggerRef}
              className="icon-button account-button"
              type="button"
              aria-label={session ? 'My account' : 'Sign in or create account'}
              aria-haspopup={session ? undefined : 'dialog'}
              aria-expanded={session ? undefined : accountPopoverOpen}
              aria-controls={!session && accountPopoverOpen ? 'account-popover' : undefined}
              onClick={() => {
                setMenuOpen(false);
                if (session) {
                  setAccountPopoverOpen(false);
                  navigate('/account');
                } else {
                  setAccountPopoverOpen((open) => !open);
                }
              }}
            >
              <UserRound />
            </button>
            {accountPopoverOpen && (
              <AccountPopover
                session={session}
                sessionError={sessionError}
                onClose={() => setAccountPopoverOpen(false)}
              />
            )}
          </div>
          <Link className="icon-button" to="/wishlist" aria-label="Wishlist">
            <Heart />
          </Link>
          <ShoppingBagLink />
        </div>
      </header>

      {searchOpen && (
        <div
          ref={searchDialogRef}
          id="product-search-dialog"
          className="search-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Search products and collections"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="search-dialog">
            <div className="search-dialog-field">
              <input
                ref={searchInputRef}
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    submitSearch();
                  }
                }}
                placeholder="Search products or collections"
                aria-label="Search products or collections"
              />
              <button
                className="search-dialog-close"
                type="button"
                aria-label="Close search"
                onClick={() => setSearchOpen(false)}
              >
                <X aria-hidden="true" />
              </button>
            </div>
            {searchInput.trim() && (
              <p className="search-dialog-hint">PRESS ENTER TO VIEW MATCHING PRODUCTS</p>
            )}
            <div className="search-collections" aria-label="Browse collections">
              <Link
                className="search-collection"
                to="/collections/womens-wear"
                onClick={() => {
                  setSearchInput('');
                  setSearchOpen(false);
                }}
              >
                <img
                  src="https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=1000&q=85"
                  alt=""
                />
                <span>WOMEN'S COLLECTION</span>
              </Link>
              <Link
                className="search-collection"
                to="/collections/mens-wear"
                onClick={() => {
                  setSearchInput('');
                  setSearchOpen(false);
                }}
              >
                <img
                  src="https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=1000&q=85"
                  alt=""
                />
                <span>MEN'S COLLECTION</span>
              </Link>
            </div>
          </div>
        </div>
      )}

      <section className="hero">
        <img
          className="hero-image"
          src="https://images.unsplash.com/photo-1609377375732-7abb74e435d9?auto=format&fit=crop&w=2200&h=1150&crop=focalpoint&fp-x=0.5&fp-y=0.6&fp-z=1.0&q=85"
          alt="Two athletes in sportswear standing on outdoor steps"
          loading="eager"
          decoding="async"
          fetchPriority="high"
        />
        <div className="hero-shade" />
        <div className="hero-content">
          <p className="eyebrow">A COLOMBO TAKE ON EVERYDAY STYLE</p>
          <h1>
            Style that
            <br />
            <em>speaks.</em>
          </h1>
          <p className="hero-copy">
            Thoughtful everyday fashion.
            <br />
            Made to move with you.
          </p>
          <div className="hero-actions">
            <Link
              className="primary-button"
              to="/collections/womens-wear"
            >
              SHOP WOMEN <ArrowRight size={15} />
            </Link>
            <Link
              className="hero-secondary-button"
              to="/collections/mens-wear"
            >
              SHOP MEN
            </Link>
          </div>
        </div>
        <div className="hero-index">
          <span>COLOMBO</span>
          <span className="index-line" />
          <span>SRI LANKA</span>
        </div>
        <p className="hero-caption">THE EVERYDAY EDIT — 2026</p>
      </section>

      <section className="new-arrivals" id="new-arrivals" aria-labelledby="new-arrivals-heading">
        <ProductCatalog
          collectionSlug="new-arrivals"
          isPlusSize={false}
          searchInput={searchInput}
          onSearchInputChange={setSearchInput}
          showGenderFilters={false}
          layout="carousel"
          carouselTitle="NEW COLLECTION + RESTOCKS"
          carouselLink="/collections/new-arrivals"
        />
      </section>

      <section className="home-feature-banner" aria-label="The denim edit">
        <picture>
          <img
            src="/images/home-denim-edit.jpg"
            alt="Three women in denim outfits standing between vintage cars"
            loading="lazy"
            decoding="async"
          />
        </picture>
        <div className="home-feature-banner-shade" />
        <div className="home-feature-banner-content">
          <p className="eyebrow">THE DENIM EDIT</p>
          <h2>
            Everyday
            <br />
            <em>denim, redefined.</em>
          </h2>
          <Link className="light-button" to="/collections/womens-wear">
            EXPLORE WOMEN'S WEAR <ArrowRight size={15} />
          </Link>
        </div>
      </section>

      <div id="collections">
        <HomeCollectionRail gender="women" title="Shop Women's" />
        <HomeCollectionRail gender="men" title="Shop Men's" />
      </div>

      <HomeShopByStyle />

      <section className="home-feature-banner home-feature-banner-essentials" aria-label="Everyday essentials">
        <picture>
          <source
            media="(max-width: 760px)"
            srcSet="https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=900&h=1100&q=85"
          />
          <img
            src="https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=2200&h=1150&q=85"
            alt="Modern fashion styling for everyday wear"
            loading="lazy"
            decoding="async"
          />
        </picture>
        <div className="home-feature-banner-shade" />
        <div className="home-feature-banner-content">
          <p className="eyebrow">EVERYDAY ESSENTIALS</p>
          <h2>
            Considered
            <br />
            <em>from the start.</em>
          </h2>
          <Link className="light-button" to="/collections/womens-wear/everyday-essentials">
            SHOP THE EDIT <ArrowRight size={15} />
          </Link>
        </div>
      </section>

      <section className="home-shoes-banner" aria-labelledby="home-shoes-title">
        <picture>
          <source
            media="(max-width: 760px)"
            srcSet="https://images.unsplash.com/photo-1495555961986-6d4c1ecb7be3?auto=format&fit=crop&w=900&h=1100&q=85"
          />
          <img
            src="https://images.unsplash.com/photo-1495555961986-6d4c1ecb7be3?auto=format&fit=crop&w=2200&h=700&q=85"
            alt="A row of sneakers in a dramatic studio setting"
            loading="lazy"
            decoding="async"
          />
        </picture>
        <div className="home-shoes-banner-shade" />
        <div className="home-shoes-banner-content">
          <p className="eyebrow">THE FINISHING TOUCH</p>
          <h2 id="home-shoes-title">Shop shoes.</h2>
          <p>Our footwear edit is on its way.</p>
          <span className="home-shoes-coming-soon" role="status">
            COMING SOON
          </span>
        </div>
      </section>

      <section className="home-category-tiles" aria-label="Explore more collections">
        <Link className="home-category-tile" to="/collections/womens-wear">
          <img
            src="https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=850&h=1060&q=85"
            alt="Women's contemporary fashion"
            loading="lazy"
            decoding="async"
          />
          <span className="home-category-tile-shade" />
          <span className="home-category-tile-label">SHOP WOMEN</span>
        </Link>
        <Link className="home-category-tile" to="/collections/mens-wear">
          <img
            src="https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=850&h=1060&q=85"
            alt="Men's everyday fashion"
            loading="lazy"
            decoding="async"
          />
          <span className="home-category-tile-shade" />
          <span className="home-category-tile-label">SHOP MEN</span>
        </Link>
        <Link className="home-category-tile" to="/collections/kids-wear">
          <img
            src="https://images.unsplash.com/photo-1519238263530-99bdd11df2ea?auto=format&fit=crop&w=850&h=1060&q=85"
            alt="Kids enjoying a bright outdoor day"
            loading="lazy"
            decoding="async"
          />
          <span className="home-category-tile-shade" />
          <span className="home-category-tile-label">SHOP KIDS</span>
        </Link>
      </section>

      <footer className="footer">
        <div className="footer-top">
          <div>
            <Link className="footer-wordmark" to="/">
              THE FASHION STORE
            </Link>
            <p>Everyday fashion, thoughtfully found.</p>
          </div>
          <div className="footer-links">
            <Link to="/collections/new-arrivals">COLLECTIONS</Link>
            <Link to="/collections/new-arrivals">NEW ARRIVALS</Link>
            <Link to="/collections/plus-size">PLUS SIZE</Link>
            <Link to="/track-order">TRACK ORDER</Link>
          </div>
          <div className="footer-links">
            <span>VISIT US</span>
            <span>BAMBALAPITIYA, COLOMBO</span>
            <span>SRI LANKA</span>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} THE FASHION STORE</span>
          <span>MADE FOR EVERYDAY LIVING.</span>
        </div>
        {import.meta.env.DEV && (
          <div className="dev-status">
            <span>DEVELOPMENT STATUS</span>
            <span
              className={
                apiStatus === 'online' ? 'status-ok' : apiStatus === 'offline' ? 'status-error' : ''
              }
            >
              API: {apiStatus.toUpperCase()}
            </span>
            <span>DATABASE: {dbStatus.toUpperCase()}</span>
          </div>
        )}
      </footer>
    </main>
  );
}

function NotFoundPage() {
  return (
    <main className="product-detail-page">
      <div className="product-detail-message">
        <p className="eyebrow">404 · PAGE NOT FOUND</p>
        <h1>We could not find that page.</h1>
        <Link className="text-link" to="/">
          RETURN TO THE COLLECTION
        </Link>
      </div>
    </main>
  );
}

function RouteDocumentTitle() {
  const { pathname } = useLocation();

  useEffect(() => {
    const titles: Record<string, string> = {
      '/': 'The Fashion Store — Bambalapitiya',
      '/collections/womens-wear': "Women's Wear — The Fashion Store",
      '/collections/mens-wear': "Men's Wear — The Fashion Store",
      '/collections/kids-wear': "Kids' Wear — The Fashion Store",
      '/collections/plus-size': 'Plus Size — The Fashion Store',
      '/collections/new-arrivals': 'New Arrivals — The Fashion Store',
      '/bag': 'Shopping bag — The Fashion Store',
      '/wishlist': 'Wishlist — The Fashion Store',
      '/account': 'My account — The Fashion Store',
      '/checkout': 'Checkout — The Fashion Store',
      '/track-order': 'Track an order — The Fashion Store',
      '/admin/login': 'Administrator sign in — The Fashion Store',
      '/admin/orders': 'Order management — The Fashion Store',
      '/admin/delivery': 'Delivery settings — The Fashion Store',
    };
    const collectionPath = pathname.match(/^\/collections\/([^/]+)(?:\/([^/]+))?$/);
    const collectionNames: Record<string, string> = {
      'womens-wear': "Women's Wear",
      'mens-wear': "Men's Wear",
      'kids-wear': "Kids' Wear",
      'plus-size': 'Plus Size',
      'new-arrivals': 'New Arrivals',
    };
    const subcategoryTitle = collectionPath?.[2]
      ?.split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
    const collectionTitle = collectionPath
      ? `${subcategoryTitle ? `${subcategoryTitle} — ` : ''}${collectionNames[collectionPath[1]] ?? collectionPath[1]} — The Fashion Store`
      : undefined;
    const productPath = pathname.match(/^\/products\/([^/]+)$/);
    const productName = productPath
      ? productPath[1]
          .split('-')
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(' ')
      : undefined;
    document.title =
      titles[pathname] ??
      collectionTitle ??
      (productName
        ? `${productName} — The Fashion Store`
        : 'Page not found — The Fashion Store');
  }, [pathname]);

  return null;
}

function App() {
  return (
    <CustomerSessionProvider>
      <CustomerSavedItemsSync />
      <RouteDocumentTitle />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/collections/:slug/:subcategorySlug?" element={<CollectionPage />} />
        <Route path="/products/:slug" element={<ProductDetailPage />} />
        <Route path="/bag" element={<CartPage />} />
        <Route path="/wishlist" element={<WishlistPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/track-order" element={<OrderTrackingPage />} />
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route element={<AdminRouteGuard />}>
          <Route path="/admin/delivery" element={<AdminDeliveryPage />} />
          <Route path="/admin/orders" element={<AdminOrdersPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </CustomerSessionProvider>
  );
}

export default App;
