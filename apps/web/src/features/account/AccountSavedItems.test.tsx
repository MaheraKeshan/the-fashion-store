import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/testUtils';
import { useCartStore } from '../cart/cartStore';
import { useWishlistStore } from '../wishlist/wishlistStore';
import { AccountPage } from './AccountPage';
import { AccountPopover } from './AccountPopover';
import { CustomerSavedItemsSync } from './CustomerSavedItemsSync';
import { CustomerSessionProvider, useCustomerSession } from './customerSessionContext';

const mockCsrfToken = 'a'.repeat(32);

function makeSessionResponse(email = 'customer@example.com') {
  return {
    success: true,
    data: {
      user: {
        name: 'Ayesha Perera',
        email,
        marketingEmailOptIn: false,
      },
      csrfToken: mockCsrfToken,
      expiresAt: '2026-12-31T23:59:59.000Z',
    },
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function SessionPopoverHarness() {
  const { session, sessionError, setAuthenticatedSession } = useCustomerSession();
  return (
    <div>
      <AccountPopover session={session} sessionError={sessionError} onClose={() => {}} />
      <button
        type="button"
        onClick={() =>
          setAuthenticatedSession({
            user: {
              name: 'Ayesha Perera',
              email: 'customer@example.com',
              marketingEmailOptIn: false,
            },
            csrfToken: mockCsrfToken,
            expiresAt: '2026-12-31T23:59:59.000Z',
          })
        }
      >
        Simulate Sign In
      </button>
      <CustomerSavedItemsSync />
    </div>
  );
}

describe('Customer account and saved items', () => {
  it('shows signed-out state when session is 401 and keeps guest cart/wishlist local', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(jsonResponse({ message: 'Not signed in.' }, 401));

    useCartStore.getState().addItem('guest-var-1');
    useWishlistStore.getState().toggle('linen-dress');

    renderWithProviders(
      <CustomerSessionProvider>
        <SessionPopoverHarness />
      </CustomerSessionProvider>,
    );

    expect(await screen.findByText('Sign in or create account')).toBeInTheDocument();
    expect(useCartStore.getState().items).toEqual([{ variantId: 'guest-var-1', quantity: 1 }]);
    expect(useWishlistStore.getState().slugs).toEqual(['linen-dress']);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('merges guest cart and wishlist into account on sign-in and clears stores on sign-out', async () => {
    const user = userEvent.setup();

    useCartStore.setState({
      items: [
        { variantId: 'shared-var', quantity: 2 },
        { variantId: 'guest-only-var', quantity: 1 },
      ],
    });
    useWishlistStore.setState({ slugs: ['guest-silk-top'] });

    let savedCartBody: unknown;
    let savedWishlistBody: unknown;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.endsWith('/customer/auth/session')) {
        return jsonResponse({ message: 'Not signed in.' }, 401);
      }
      if (url.endsWith('/customer/auth/cart') && method === 'GET') {
        return jsonResponse({
          success: true,
          data: {
            items: [
              {
                variantId: 'shared-var',
                quantity: 1,
                product: { name: 'Shared Item', slug: 'shared-item', image: null },
                variant: { size: 'M', color: 'Black' },
                available: true,
                availableQuantity: 5,
                unitPrice: 3000,
                lineTotal: 3000,
              },
            ],
            subtotal: 3000,
          },
        });
      }
      if (url.endsWith('/customer/auth/wishlist') && method === 'GET') {
        return jsonResponse({
          success: true,
          data: {
            items: [{ productId: 'prod-remote-1', slug: 'remote-linen-skirt' }],
          },
        });
      }
      if (url.includes('/products/guest-silk-top')) {
        return jsonResponse({
          success: true,
          data: {
            _id: 'prod-guest-1',
            name: 'Guest Silk Top',
            slug: 'guest-silk-top',
            description: 'Silk top.',
            category: { _id: 'cat-1', name: 'Tops', slug: 'tops' },
            collections: [],
            gender: 'women',
            tags: [],
            images: [],
            isActive: true,
            isFeatured: false,
            variants: [
              {
                _id: 'var-guest-silk',
                sku: 'GST-S',
                size: 'S',
                color: 'Cream',
                price: 3500,
                stockQuantity: 3,
                isActive: true,
              },
            ],
          },
        });
      }
      if (url.endsWith('/customer/auth/cart') && method === 'PUT') {
        savedCartBody = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          success: true,
          data: { items: [], subtotal: 0 },
        });
      }
      if (url.endsWith('/customer/auth/wishlist') && method === 'PUT') {
        savedWishlistBody = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({
          success: true,
          data: { items: [] },
        });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    renderWithProviders(
      <CustomerSessionProvider>
        <SessionPopoverHarness />
      </CustomerSessionProvider>,
    );

    expect(await screen.findByText('Sign in or create account')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Simulate Sign In' }));

    await waitFor(() => {
      expect(screen.getByText('customer@example.com')).toBeInTheDocument();
      expect(savedCartBody).toEqual({
        items: [
          { variantId: 'shared-var', quantity: 3 },
          { variantId: 'guest-only-var', quantity: 1 },
        ],
      });
      expect(savedWishlistBody).toEqual({
        productIds: ['prod-remote-1', 'prod-guest-1'],
      });
    });

    expect(useCartStore.getState().items).toEqual([
      { variantId: 'shared-var', quantity: 3 },
      { variantId: 'guest-only-var', quantity: 1 },
    ]);
    expect(useWishlistStore.getState().slugs).toEqual(['remote-linen-skirt', 'guest-silk-top']);
  });

  it('clears session, cart, and wishlist on sign-out', async () => {
    const user = userEvent.setup();

    useCartStore.setState({ items: [{ variantId: 'var-signed-in', quantity: 2 }] });
    useWishlistStore.setState({ slugs: ['signed-in-dress'] });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (url.endsWith('/customer/auth/session')) {
        return jsonResponse(makeSessionResponse('signedin@example.com'));
      }
      if (url.includes('/customer/auth/orders')) {
        return jsonResponse({ success: true, data: [], pagination: {} });
      }
      if (url.endsWith('/customer/auth/sessions')) {
        return jsonResponse({ success: true, data: [] });
      }
      if (url.endsWith('/customer/auth/logout') && method === 'POST') {
        return jsonResponse({ success: true, data: { signedOut: true } });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    renderWithProviders(
      <CustomerSessionProvider>
        <AccountPage />
      </CustomerSessionProvider>,
      { initialEntries: ['/account'] },
    );

    const signOutButton = await screen.findByRole('button', { name: 'Sign out' });
    await user.click(signOutButton);

    await waitFor(() => {
      expect(useCartStore.getState().items).toEqual([]);
      expect(useWishlistStore.getState().slugs).toEqual([]);
    });
    expect(await screen.findByRole('heading', { name: 'Sign in.' })).toBeInTheDocument();
  });

  it('preserves saved items and shows retry notice when saved-items sync fails temporarily', async () => {
    useCartStore.setState({ items: [{ variantId: 'var-keep-1', quantity: 1 }] });
    useWishlistStore.setState({ slugs: ['keep-this-piece'] });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/customer/auth/session')) {
        return jsonResponse(makeSessionResponse('resilient@example.com'));
      }
      if (url.endsWith('/customer/auth/cart')) {
        return jsonResponse({ message: 'Saved bag temporarily unavailable.' }, 503);
      }
      if (url.endsWith('/customer/auth/wishlist')) {
        return jsonResponse({
          success: true,
          data: { items: [{ productId: 'prod-1', slug: 'keep-this-piece' }] },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      renderWithProviders(
        <CustomerSessionProvider>
          <CustomerSavedItemsSync />
        </CustomerSessionProvider>,
      );
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Saved bag temporarily unavailable.');
    expect(screen.getByRole('button', { name: 'TRY AGAIN' })).toBeInTheDocument();

    // Existing local cart and wishlist must not be cleared on temporary failure
    expect(useCartStore.getState().items).toEqual([{ variantId: 'var-keep-1', quantity: 1 }]);
    expect(useWishlistStore.getState().slugs).toEqual(['keep-this-piece']);
  });
});
