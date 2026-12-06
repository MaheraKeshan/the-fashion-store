import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CreditCard,
  Heart,
  MapPin,
  Menu,
  PackageCheck,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { Route, Routes, Link, useLocation } from 'react-router-dom';
import { ProductCatalog } from './features/catalog/ProductCatalog';
import { CollectionPage } from './features/catalog/CollectionPage';
import { ProductDetailPage } from './features/catalog/ProductDetailPage';
import { CartPage } from './features/cart/CartPage';
import { ShoppingBagLink } from './features/cart/ShoppingBagLink';
import { CheckoutPage } from './features/checkout/CheckoutPage';
import { OrderTrackingPage } from './features/checkout/OrderTrackingPage';
import { AdminDeliveryPage } from './features/checkout/AdminDeliveryPage';
import { AdminOrdersPage } from './features/checkout/AdminOrdersPage';
import { AdminRouteGuard } from './features/admin/AdminAuth';
import { AdminLoginPage } from './features/admin/AdminLoginPage';
import { API_URL, type ProductGender } from './features/catalog/productApi';
import { WishlistPage } from './features/wishlist/WishlistPage';
import { AccountPage } from './features/account/AccountPage';
import { CustomerSessionProvider } from './features/account/customerSessionContext';
import { CustomerSavedItemsSync } from './features/account/CustomerSavedItemsSync';

type ApiHealth = {
  status: string;
  service: string;
  database: string;
};

function HomePage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [apiStatus, setApiStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [dbStatus, setDbStatus] = useState('Checking');
  const [gender, setGender] = useState<ProductGender>();
  const [isPlusSize, setIsPlusSize] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchDialogRef = useRef<HTMLDivElement>(null);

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
          onClick={() => setMenuOpen(!menuOpen)}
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
              setSearchOpen(true);
            }}
          >
            <Search />
          </button>
          <Link className="icon-button account-button" to="/account" aria-label="Customer account">
            <UserRound />
          </Link>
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

      <section className="store-benefits" aria-label="Shopping details">
        <div className="store-benefit">
          <CreditCard aria-hidden="true" />
          <div>
            <strong>PRICES IN LKR</strong>
            <span>Clear local pricing</span>
          </div>
        </div>
        <div className="store-benefit">
          <MapPin aria-hidden="true" />
          <div>
            <strong>LOCAL DELIVERY</strong>
            <span>See available areas at checkout</span>
          </div>
        </div>
        <div className="store-benefit">
          <PackageCheck aria-hidden="true" />
          <div>
            <strong>ORDER TRACKING</strong>
            <span>Follow your order status online</span>
          </div>
        </div>
        <div className="store-benefit">
          <Heart aria-hidden="true" />
          <div>
            <strong>SAVE YOUR EDIT</strong>
            <span>Sync favourites when signed in</span>
          </div>
        </div>
      </section>

      <section className="intro-section">
        <p className="eyebrow">THE FASHION STORE · COLOMBO</p>
        <h2>
          Good style should feel
          <br />
          <em>like your own.</em>
        </h2>
        <p>Discover considered everyday pieces, fresh essentials and styles for every shape.</p>
      </section>

      <section className="category-section" id="collections">
        <div className="section-heading">
          <div>
            <p className="eyebrow">FIND YOUR POINT OF VIEW</p>
            <h2>Explore the collections</h2>
          </div>
          <Link to="/collections/new-arrivals" className="text-link">
            VIEW ALL <ArrowRight size={14} />
          </Link>
        </div>
        <div className="category-grid">
          <Link className="category-card" to="/collections/womens-wear">
            <img
              src="https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=1000&q=85"
              alt="Women's collection"
              loading="lazy"
              decoding="async"
            />
            <span>01 / WOMEN</span>
            <strong>Everyday, elevated.</strong>
          </Link>
          <Link className="category-card" to="/collections/mens-wear">
            <img
              src="https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=1000&q=85"
              alt="Men's fashion collection"
              loading="lazy"
              decoding="async"
            />
            <span>02 / MEN</span>
            <strong>Made for your rhythm.</strong>
          </Link>
          <Link className="category-card" to="/collections/kids-wear">
            <img
              src="https://images.unsplash.com/photo-1519238263530-99bdd11df2ea?auto=format&fit=crop&w=1000&q=85"
              alt="Kids fashion collection"
              loading="lazy"
              decoding="async"
            />
            <span>03 / KIDS</span>
            <strong>Little moments, big style.</strong>
          </Link>
        </div>
      </section>

      <section className="new-arrivals" id="new-arrivals">
        <div className="section-heading">
          <div>
            <p className="eyebrow">JUST LANDED</p>
            <h2>The new edit</h2>
          </div>
          <Link to="/collections/new-arrivals" className="text-link">
            VIEW ALL <ArrowRight size={14} />
          </Link>
        </div>
        <ProductCatalog
          gender={gender}
          isPlusSize={isPlusSize}
          searchInput={searchInput}
          onSearchInputChange={setSearchInput}
          onGenderChange={setGender}
          onPlusSizeChange={setIsPlusSize}
        />
      </section>

      <section className="inclusive-section" id="plus-size">
        <img
          src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=1800&q=85"
          alt="Inclusive contemporary fashion editorial"
          loading="lazy"
          decoding="async"
        />
        <div className="inclusive-overlay" />
        <div className="inclusive-content">
          <p className="eyebrow">STYLE WITHOUT LIMITS</p>
          <h2>
            Fashion for
            <br />
            <em>every body.</em>
          </h2>
          <p>More choice. More confidence. Your style, your way.</p>
          <Link to="/collections/plus-size" className="light-button">
            EXPLORE PLUS SIZE <ArrowRight size={15} />
          </Link>
        </div>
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
