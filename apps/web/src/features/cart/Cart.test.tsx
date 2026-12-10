import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/testUtils';
import { ProductDetailPage } from '../catalog/ProductDetailPage';
import { CartPage } from './CartPage';
import { useCartStore } from './cartStore';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Cart store and CartPage', () => {
  it('adds products from ProductDetailPage, updates quantities, removes items, and computes subtotals', async () => {
    const user = userEvent.setup();
    const productPayload = {
      _id: 'prod-cart-1',
      name: 'Pleated Midi Skirt',
      slug: 'pleated-midi-skirt',
      description: 'Fluid pleats in crepe.',
      category: { _id: 'cat-1', name: 'Skirts', slug: 'skirts' },
      collections: [],
      gender: 'women',
      tags: [],
      images: [{ url: 'https://example.com/skirt.jpg', alt: 'Pleated Midi Skirt' }],
      isActive: true,
      isFeatured: false,
      variants: [
        {
          _id: 'var-skirt-m',
          sku: 'PMS-M-SAND',
          size: 'M',
          color: 'Sand',
          price: 4500,
          stockQuantity: 4,
          isActive: true,
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/products/pleated-midi-skirt')) {
        return jsonResponse({ success: true, data: productPayload });
      }
      if (url.includes('/products?')) {
        return jsonResponse({
          success: true,
          data: [],
          pagination: { page: 1, limit: 24, total: 0, totalPages: 1 },
        });
      }
      if (url.endsWith('/cart/quote')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          items: { variantId: string; quantity: number }[];
        };
        const quotedItems = parsed.items.map((item) => {
          const unitPrice = item.variantId === 'var-skirt-m' ? 4500 : 2500;
          return {
            variantId: item.variantId,
            quantity: item.quantity,
            product:
              item.variantId === 'var-skirt-m'
                ? {
                    name: 'Pleated Midi Skirt',
                    slug: 'pleated-midi-skirt',
                    image: { url: 'https://example.com/skirt.jpg', alt: 'Pleated Midi Skirt' },
                  }
                : { name: 'Ribbed Tank', slug: 'ribbed-tank', image: null },
            variant:
              item.variantId === 'var-skirt-m'
                ? { size: 'M', color: 'Sand' }
                : { size: 'S', color: 'White' },
            available: true,
            availableQuantity: 4,
            unitPrice,
            lineTotal: unitPrice * item.quantity,
          };
        });
        const subtotal = quotedItems.reduce((sum, item) => sum + (item.lineTotal ?? 0), 0);
        return jsonResponse({ success: true, data: { items: quotedItems, subtotal } });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    // Add item from ProductDetailPage
    const detailRender = renderWithProviders(
      <Routes>
        <Route path="/products/:slug" element={<ProductDetailPage />} />
      </Routes>,
      { initialEntries: ['/products/pleated-midi-skirt'] },
    );

    const addButton = await screen.findByRole('button', { name: 'ADD TO BAG' });
    await user.click(addButton);
    expect(useCartStore.getState().items).toEqual([{ variantId: 'var-skirt-m', quantity: 1 }]);
    detailRender.unmount();

    // Add a second distinct item and render CartPage
    useCartStore.getState().addItem('var-tank-s');

    renderWithProviders(<CartPage />);

    expect(await screen.findByText('Pleated Midi Skirt')).toBeInTheDocument();
    expect(screen.getByText('Ribbed Tank')).toBeInTheDocument();
    expect(screen.getByText(/7,000/)).toBeInTheDocument();

    // Increase quantity of Pleated Midi Skirt from 1 -> 2 (subtotal 4500*2 + 2500 = 11,500)
    await user.click(screen.getByRole('button', { name: 'Increase quantity for Pleated Midi Skirt' }));
    await waitFor(() => {
      expect(screen.getByText(/11,500/)).toBeInTheDocument();
    });

    // Decrease quantity from 2 -> 1 (subtotal back to 7,000)
    await user.click(screen.getByRole('button', { name: 'Decrease quantity for Pleated Midi Skirt' }));
    await waitFor(() => {
      expect(screen.getByText(/7,000/)).toBeInTheDocument();
    });

    // Remove first item -> only Ribbed Tank (2,500) remains
    const removeButtons = screen.getAllByRole('button', { name: 'REMOVE' });
    await user.click(removeButtons[0]);
    await waitFor(() => {
      expect(screen.queryByText('Pleated Midi Skirt')).not.toBeInTheDocument();
    });
    expect(screen.getAllByText(/2,500/).length).toBeGreaterThanOrEqual(2);

    // Clear bag shows empty state
    await user.click(screen.getByRole('button', { name: 'CLEAR BAG' }));
    expect(
      await screen.findByText('Your bag is waiting for something considered.'),
    ).toBeInTheDocument();
  });

  it('persists cart items to localStorage and restores them on rehydration', async () => {
    useCartStore.getState().addItem('var-persist-1');
    useCartStore.getState().setQuantity('var-persist-1', 3);

    const persistedRaw = localStorage.getItem('the-fashion-store-cart');
    expect(persistedRaw).toBeTruthy();
    expect(JSON.parse(persistedRaw!).state.items).toEqual([
      { variantId: 'var-persist-1', quantity: 3 },
    ]);

    // Simulate memory reset and rehydration from localStorage
    useCartStore.setState({ items: [] });
    expect(useCartStore.getState().items).toEqual([]);
    localStorage.setItem('the-fashion-store-cart', persistedRaw!);

    await useCartStore.persist.rehydrate();
    expect(useCartStore.getState().items).toEqual([{ variantId: 'var-persist-1', quantity: 3 }]);
  });
});
