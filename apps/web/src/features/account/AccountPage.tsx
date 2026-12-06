import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Mail, MapPin, ShieldCheck } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import {
  fetchCustomerOrders,
  loginCustomer,
  logoutCustomer,
  registerCustomer,
  updateCustomerProfile,
  updateCustomerDeliveryAddress,
  changeCustomerPassword,
  fetchCustomerSessions,
  revokeOtherCustomerSessions,
  updateCustomerMarketingPreference,
  requestCustomerPasswordReset,
  completeCustomerPasswordReset,
  type CustomerOrder,
  type CustomerSessionSummary,
} from './customerAuthApi';
import { useCustomerSession } from './customerSessionContext';
import { useCartStore } from '../cart/cartStore';
import { useWishlistStore } from '../wishlist/wishlistStore';
import { fetchProducts } from '../catalog/productApi';

const priceFormatter = new Intl.NumberFormat('en-LK', {
  style: 'currency',
  currency: 'LKR',
  maximumFractionDigits: 0,
});

export function AccountPage() {
  const location = useLocation();
  const {
    session,
    sessionError,
    setAuthenticatedSession,
    updateSession,
    clearSession,
  } = useCustomerSession();
  const [accountTab, setAccountTab] = useState<'orders' | 'profile'>(() =>
    location.hash === '#account-orders' ? 'orders' : 'profile',
  );
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(() => {
    const state: unknown = location.state;
    if (typeof state !== 'object' || state === null || !('email' in state)) return '';
    return typeof state.email === 'string' ? state.email.slice(0, 254) : '';
  });
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [orders, setOrders] = useState<CustomerOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [nextCursor, setNextCursor] = useState<string>();
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileEditing, setProfileEditing] = useState(false);
  const [addressEditing, setAddressEditing] = useState(false);
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [addressArea, setAddressArea] = useState('');
  const [addressPostalCode, setAddressPostalCode] = useState('');
  const [addressInstructions, setAddressInstructions] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [sessions, setSessions] = useState<CustomerSessionSummary[]>([]);
  const [resetEmail, setResetEmail] = useState('');
  const [resetRequested, setResetRequested] = useState(false);
  const [resetPassword, setResetPassword] = useState('');
  const orderHighlightsQuery = useQuery({
    queryKey: ['account-order-highlights'],
    queryFn: () => fetchProducts({ limit: 4, sort: 'newest' }),
    enabled: Boolean(session && accountTab === 'orders' && !ordersLoading && orders.length === 0),
  });
  const resetToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('token') ?? ''
      : '';

  useEffect(() => {
    setAccountTab(location.hash === '#account-orders' ? 'orders' : 'profile');
  }, [location.hash]);

  useEffect(() => {
    if (!session) return;
    setProfileName(session.user.name);
    setProfilePhone(session.user.phone ?? '');
    setAddressLine1(session.user.deliveryAddress?.line1 ?? '');
    setAddressLine2(session.user.deliveryAddress?.line2 ?? '');
    setAddressArea(session.user.deliveryAddress?.area ?? '');
    setAddressPostalCode(session.user.deliveryAddress?.postalCode ?? '');
    setAddressInstructions(session.user.deliveryAddress?.instructions ?? '');
  }, [session]);

  useEffect(() => {
    if (!session) {
      setOrders([]);
      setNextCursor(undefined);
      setSessions([]);
      return;
    }
    setOrdersLoading(true);
    fetchCustomerOrders()
      .then((page) => {
        setOrders(page.data);
        setNextCursor(page.pagination.nextCursor);
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Unable to load your orders.');
      })
      .finally(() => setOrdersLoading(false));
  }, [session?.csrfToken]);

  useEffect(() => {
    if (!session) return;
    fetchCustomerSessions()
      .then(setSessions)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'Unable to load account sessions.');
      });
  }, [session?.csrfToken]);

  const loadMoreOrders = async () => {
    if (!nextCursor) return;
    setOrdersLoading(true);
    try {
      const page = await fetchCustomerOrders(nextCursor);
      setOrders((current) => [...current, ...page.data]);
      setNextCursor(page.pagination.nextCursor);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load more orders.');
    } finally {
      setOrdersLoading(false);
    }
  };

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setError('');
    try {
      const user = await updateCustomerProfile(
        session.csrfToken,
        profileName,
        profilePhone,
      );
      updateSession({
        ...session,
        user,
      });
      setProfileEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update your profile.');
    } finally {
      setSubmitting(false);
    }
  };

  const saveAddress = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setError('');
    try {
      const user = await updateCustomerDeliveryAddress(session.csrfToken, {
        line1: addressLine1,
        ...(addressLine2 && { line2: addressLine2 }),
        area: addressArea,
        ...(addressPostalCode && { postalCode: addressPostalCode }),
        ...(addressInstructions && { instructions: addressInstructions }),
      });
      updateSession({ ...session, user });
      setAddressEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save your delivery address.');
    } finally {
      setSubmitting(false);
    }
  };

  const savePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setError('');
    try {
      await changeCustomerPassword(
        session.csrfToken,
        currentPassword,
        newPassword,
      );
      setCurrentPassword('');
      setNewPassword('');
      setSessions((current) => current.filter((item) => item.isCurrent));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to change your password.');
    } finally {
      setSubmitting(false);
    }
  };

  const revokeOthers = async () => {
    if (!session) return;
    setSubmitting(true);
    setError('');
    try {
      await revokeOtherCustomerSessions(session.csrfToken);
      setSessions((current) => current.filter((item) => item.isCurrent));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to revoke other sessions.');
    } finally {
      setSubmitting(false);
    }
  };

  const updateMarketingPreference = async (emailOptIn: boolean) => {
    if (!session) return;
    setSubmitting(true);
    setError('');
    try {
      const savedPreference = await updateCustomerMarketingPreference(
        session.csrfToken,
        emailOptIn,
      );
      updateSession({
        ...session,
        user: { ...session.user, marketingEmailOptIn: savedPreference },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update your email preferences.');
    } finally {
      setSubmitting(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const activeSession =
        mode === 'register'
          ? await registerCustomer(name, email, password)
          : await loginCustomer(email, password);
      setAuthenticatedSession(activeSession);
      setProfileName(activeSession.user.name);
      setProfilePhone(activeSession.user.phone ?? '');
      setAddressLine1(activeSession.user.deliveryAddress?.line1 ?? '');
      setAddressLine2(activeSession.user.deliveryAddress?.line2 ?? '');
      setAddressArea(activeSession.user.deliveryAddress?.area ?? '');
      setAddressPostalCode(activeSession.user.deliveryAddress?.postalCode ?? '');
      setAddressInstructions(activeSession.user.deliveryAddress?.instructions ?? '');
      setPassword('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to continue.');
    } finally {
      setSubmitting(false);
    }
  };

  const requestReset = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await requestCustomerPasswordReset(resetEmail);
      setResetRequested(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to request a reset.');
    } finally {
      setSubmitting(false);
    }
  };

  const completeReset = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await completeCustomerPasswordReset(resetToken, resetPassword);
      setResetPassword('');
      setMode('login');
      globalThis.history.replaceState({}, '', '/account');
      setError('Password reset complete. Please sign in.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to complete the reset.');
    } finally {
      setSubmitting(false);
    }
  };

  const signOut = async () => {
    if (!session) return;
    setSubmitting(true);
    setError('');
    try {
      await logoutCustomer(session.csrfToken);
      clearSession();
      useCartStore.getState().clearCart();
      useWishlistStore.getState().replaceSlugs([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to sign out.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className={`account-page${session ? ' account-page-authenticated' : ''}`}>
      <header className="account-header">
        <Link className="wordmark" to="/" aria-label="The Fashion Store home">
          <span>THE FASHION STORE</span>
          <small>BAMBALAPITIYA · COLOMBO</small>
        </Link>
        <Link className="product-detail-back" to="/">
          CONTINUE SHOPPING →
        </Link>
      </header>
      <section className={`account-card${session ? ' account-dashboard-card' : ''}`}>
        {sessionError && <p className="account-error" role="alert">{sessionError}</p>}
        {session === undefined ? (
          <p role="status">Verifying your account…</p>
        ) : session ? (
          <div className="account-dashboard">
            <nav className="account-sidebar" aria-label="Account sections">
              <Link
                to="/account#account-orders"
                aria-current={accountTab === 'orders' ? 'page' : undefined}
                className={accountTab === 'orders' ? 'is-active' : undefined}
              >
                Orders
              </Link>
              <Link
                to="/account#account-profile"
                aria-current={accountTab === 'profile' ? 'page' : undefined}
                className={accountTab === 'profile' ? 'is-active' : undefined}
              >
                Profile
              </Link>
            </nav>
            <div className="account-main">
              {error && <p className="account-error" role="alert">{error}</p>}
              {accountTab === 'profile' ? (
                <div className="account-profile-page" id="account-profile">
                  <section className="account-dashboard-section" aria-labelledby="account-contact-heading">
                    <div className="account-dashboard-section-heading">
                      <h1 id="account-contact-heading">Contact</h1>
                      {!profileEditing && (
                        <button
                          className="account-outline-button"
                          type="button"
                          onClick={() => setProfileEditing(true)}
                        >
                          Edit
                        </button>
                      )}
                    </div>
                    {profileEditing ? (
                      <form className="account-profile-form" onSubmit={(event) => void saveProfile(event)}>
                        <label>
                          <span>NAME</span>
                          <input
                            value={profileName}
                            onChange={(event) => setProfileName(event.target.value)}
                            minLength={2}
                            maxLength={100}
                            required
                          />
                        </label>
                        <label>
                          <span>MOBILE NUMBER</span>
                          <input
                            value={profilePhone}
                            onChange={(event) => setProfilePhone(event.target.value)}
                            placeholder="077 123 4567"
                            maxLength={20}
                          />
                        </label>
                        <div className="account-profile-actions">
                          <button className="primary-button" type="submit" disabled={submitting}>
                            {submitting ? 'SAVING…' : 'SAVE PROFILE'}
                          </button>
                          <button
                            className="account-secondary-button"
                            type="button"
                            onClick={() => {
                              setProfileName(session.user.name);
                              setProfilePhone(session.user.phone ?? '');
                              setProfileEditing(false);
                            }}
                          >
                            CANCEL
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="account-info-card">
                        <div className="account-info-row">
                          <span>Email</span>
                          <strong>{session.user.email}</strong>
                        </div>
                        <div className="account-info-row">
                          <span>Name</span>
                          <strong>{session.user.name}</strong>
                        </div>
                        {session.user.phone && (
                          <div className="account-info-row">
                            <span>Phone</span>
                            <strong>{session.user.phone}</strong>
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  <section className="account-dashboard-section" aria-labelledby="account-addresses-heading">
                    <div className="account-dashboard-section-heading">
                      <h2 id="account-addresses-heading">Addresses</h2>
                      <button
                        className="account-outline-button"
                        type="button"
                        onClick={() => setAddressEditing((editing) => !editing)}
                      >
                        {addressEditing ? 'Cancel' : session.user.deliveryAddress ? 'Edit' : 'Add'}
                      </button>
                    </div>
                    {addressEditing ? (
                      <form className="account-profile-form" onSubmit={(event) => void saveAddress(event)}>
                        <label>
                          <span>ADDRESS LINE 1</span>
                          <input
                            value={addressLine1}
                            onChange={(event) => setAddressLine1(event.target.value)}
                            minLength={5}
                            maxLength={200}
                            required
                          />
                        </label>
                        <label>
                          <span>ADDRESS LINE 2</span>
                          <input
                            value={addressLine2}
                            onChange={(event) => setAddressLine2(event.target.value)}
                            maxLength={200}
                          />
                        </label>
                        <label>
                          <span>DELIVERY AREA</span>
                          <input
                            value={addressArea}
                            onChange={(event) => setAddressArea(event.target.value)}
                            minLength={2}
                            maxLength={100}
                            required
                          />
                        </label>
                        <label>
                          <span>POSTAL CODE</span>
                          <input
                            value={addressPostalCode}
                            onChange={(event) => setAddressPostalCode(event.target.value)}
                            inputMode="numeric"
                            pattern="[0-9]{5}"
                            maxLength={5}
                          />
                        </label>
                        <label>
                          <span>DELIVERY INSTRUCTIONS</span>
                          <input
                            value={addressInstructions}
                            onChange={(event) => setAddressInstructions(event.target.value)}
                            maxLength={300}
                          />
                        </label>
                        <button className="primary-button" type="submit" disabled={submitting}>
                          {submitting ? 'SAVING…' : 'SAVE ADDRESS'}
                        </button>
                      </form>
                    ) : session.user.deliveryAddress ? (
                      <div className="account-address-card">
                        <span className="account-address-icon"><MapPin aria-hidden="true" /></span>
                        <p>
                          {session.user.deliveryAddress.line1}
                          {session.user.deliveryAddress.line2
                            ? `, ${session.user.deliveryAddress.line2}`
                            : ''}
                          , {session.user.deliveryAddress.area}
                          {session.user.deliveryAddress.postalCode
                            ? ` ${session.user.deliveryAddress.postalCode}`
                            : ''}
                        </p>
                      </div>
                    ) : (
                      <div className="account-address-card">
                        <span className="account-address-icon"><MapPin aria-hidden="true" /></span>
                        <p>No addresses added</p>
                      </div>
                    )}
                  </section>

                  <section className="account-dashboard-section" aria-labelledby="account-marketing-heading">
                    <h2 id="account-marketing-heading">Marketing preferences</h2>
                    <label className="account-marketing-row">
                      <span className="account-marketing-label">
                        <Mail aria-hidden="true" />
                        Email
                      </span>
                      <input
                        className="account-switch-input"
                        type="checkbox"
                        role="switch"
                        checked={session.user.marketingEmailOptIn}
                        disabled={submitting}
                        onChange={(event) => void updateMarketingPreference(event.target.checked)}
                        aria-label="Email marketing preferences"
                      />
                      <span className="account-switch-track" aria-hidden="true" />
                    </label>
                  </section>

                  <div className="account-sign-out-row">
                    <button
                      className="account-outline-button"
                      type="button"
                      disabled={submitting}
                      onClick={() => void signOut()}
                    >
                      {submitting ? 'Signing out…' : 'Sign out'}
                    </button>
                    {sessions.some((item) => !item.isCurrent) && (
                      <button
                        className="account-text-button"
                        type="button"
                        disabled={submitting}
                        onClick={() => void revokeOthers()}
                      >
                        Sign out of other devices
                      </button>
                    )}
                  </div>

                  <details className="account-security-details">
                    <summary><ShieldCheck aria-hidden="true" /> Security and sessions</summary>
                    <form className="account-profile-form" onSubmit={(event) => void savePassword(event)}>
                      <label>
                        <span>CURRENT PASSWORD</span>
                        <input
                          type="password"
                          value={currentPassword}
                          onChange={(event) => setCurrentPassword(event.target.value)}
                          minLength={1}
                          maxLength={128}
                          required
                        />
                      </label>
                      <label>
                        <span>NEW PASSWORD</span>
                        <input
                          type="password"
                          value={newPassword}
                          onChange={(event) => setNewPassword(event.target.value)}
                          minLength={10}
                          maxLength={128}
                          required
                        />
                      </label>
                      <button className="primary-button" type="submit" disabled={submitting}>
                        {submitting ? 'UPDATING…' : 'CHANGE PASSWORD'}
                      </button>
                    </form>
                    {sessions.map((item) => (
                      <p className="account-session" key={item.id}>
                        <span>{item.isCurrent ? 'CURRENT SESSION' : 'OTHER SESSION'}</span>
                        <span>Expires {new Date(item.expiresAt).toLocaleString('en-LK')}</span>
                      </p>
                    ))}
                    <p className="account-saved-items-note">
                      Your bag and wishlist sync to this account. Signing out clears their cached copies
                      from this device.
                    </p>
                  </details>
                </div>
              ) : (
                <section className="account-orders" id="account-orders" aria-label="Orders">
                  {ordersLoading && orders.length === 0 ? (
                    <p role="status">Loading your orders…</p>
                  ) : orders.length === 0 ? (
                    <div className="account-orders-welcome">
                      <div className="account-orders-welcome-header">
                        <div>
                          <h1>Welcome</h1>
                          <p>Ready to shop?</p>
                        </div>
                        <Link className="account-shop-now" to="/collections/new-arrivals">
                          SHOP NOW <ArrowRight aria-hidden="true" />
                        </Link>
                      </div>
                      {orderHighlightsQuery.isPending ? (
                        <p className="account-products-status" role="status">
                          Loading the latest pieces…
                        </p>
                      ) : orderHighlightsQuery.isError ? (
                        <p className="account-products-status" role="alert">
                          {orderHighlightsQuery.error.message}
                        </p>
                      ) : (
                        <div className="account-order-highlights">
                          {orderHighlightsQuery.data.data.slice(0, 4).map((product) => {
                            const image = product.images[0];
                            return (
                              <Link
                                className="account-order-highlight"
                                to={`/products/${encodeURIComponent(product.slug)}`}
                                key={product._id}
                              >
                                {image ? (
                                  <img src={image.url} alt={image.alt} loading="lazy" />
                                ) : (
                                  <span className="account-order-highlight-fallback">
                                    {product.name}
                                  </span>
                                )}
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <h1 className="account-orders-heading">Orders</h1>
                      {orders.map((order) => (
                        <article className="account-order" key={order.orderNumber}>
                          <div>
                            <span>ORDER</span>
                            <strong>{order.orderNumber}</strong>
                          </div>
                          <div>
                            <span>STATUS</span>
                            <strong>{order.status.toUpperCase()}</strong>
                          </div>
                          <div>
                            <span>TOTAL</span>
                            <strong>{priceFormatter.format(order.totalLkr)}</strong>
                          </div>
                          <div>
                            <span>PLACED</span>
                            <strong>{new Date(order.createdAt).toLocaleDateString('en-LK')}</strong>
                          </div>
                          <Link
                            className="text-link"
                            to={`/track-order?orderNumber=${encodeURIComponent(order.orderNumber)}`}
                          >
                            TRACK
                          </Link>
                        </article>
                      ))}
                      {nextCursor && (
                        <button
                          className="account-load-orders"
                          type="button"
                          disabled={ordersLoading}
                          onClick={() => void loadMoreOrders()}
                        >
                          {ordersLoading ? 'LOADING…' : 'LOAD MORE'}
                        </button>
                      )}
                    </>
                  )}
                </section>
              )}
            </div>
          </div>
        ) : (
          <>
            <p className="eyebrow">MY ACCOUNT</p>
            <h1>
              {resetToken
                ? 'Reset your password.'
                : mode === 'login'
                  ? 'Sign in.'
                  : 'Create an account.'}
            </h1>
            {resetToken ? (
              <form className="account-form" onSubmit={(event) => void completeReset(event)}>
                <label>
                  <span>NEW PASSWORD</span>
                  <input
                    type="password"
                    value={resetPassword}
                    onChange={(event) => setResetPassword(event.target.value)}
                    minLength={10}
                    maxLength={128}
                    required
                  />
                </label>
                {error && <p className="account-error" role="alert">{error}</p>}
                <button className="primary-button" type="submit" disabled={submitting}>
                  {submitting ? 'RESETTING…' : 'RESET PASSWORD'}
                </button>
              </form>
            ) : (
              <>
            <div className="account-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => setMode('login')}
              >
                SIGN IN
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                onClick={() => setMode('register')}
              >
                REGISTER
              </button>
            </div>
            <form className="account-form" onSubmit={(event) => void submit(event)}>
              {mode === 'register' && (
                <label>
                  <span>NAME</span>
                  <input value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={100} required />
                </label>
              )}
              <label>
                <span>EMAIL</span>
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required />
              </label>
              <label>
                <span>PASSWORD</span>
                <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={mode === 'register' ? 10 : 1} maxLength={128} required />
              </label>
              {error && <p className="account-error" role="alert">{error}</p>}
              <button className="primary-button" type="submit" disabled={submitting}>
                {submitting ? 'PLEASE WAIT…' : mode === 'login' ? 'SIGN IN' : 'CREATE ACCOUNT'}
              </button>
            </form>
            {mode === 'login' && (
              <form className="account-reset-request" onSubmit={(event) => void requestReset(event)}>
                <label>
                  <span>FORGOT YOUR PASSWORD?</span>
                  <input
                    type="email"
                    value={resetEmail}
                    onChange={(event) => setResetEmail(event.target.value)}
                    placeholder="Email address"
                    maxLength={254}
                    required
                  />
                </label>
                <button className="account-edit-button" type="submit" disabled={submitting}>
                  SEND RESET LINK
                </button>
                {resetRequested && (
                  <p role="status">
                    If an account exists for that email, reset instructions will be sent.
                  </p>
                )}
              </form>
            )}
              </>
            )}
          </>
        )}
      </section>
    </main>
  );
}
