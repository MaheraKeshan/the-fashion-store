import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { useCartStore } from '../features/cart/cartStore';
import { useWishlistStore } from '../features/wishlist/wishlistStore';

afterEach(() => {
  cleanup();
  localStorage.clear();
  useCartStore.setState({ items: [] });
  useWishlistStore.setState({ slugs: [] });
  vi.restoreAllMocks();
});
