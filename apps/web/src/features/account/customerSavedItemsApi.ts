import { z } from 'zod';
import { API_URL } from '../catalog/productApi';
import { CustomerAuthError } from './customerAuthApi';
import type { CartItem } from '../cart/cartStore';

const errorResponseSchema = z.object({ message: z.string().optional() });

const savedCartResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    items: z.array(
      z.object({
        variantId: z.string(),
        quantity: z.number().int().min(1).max(99),
        product: z
          .object({
            name: z.string(),
            slug: z.string(),
            image: z.object({ url: z.string(), alt: z.string() }).nullable(),
          })
          .nullable(),
        variant: z.object({ size: z.string(), color: z.string() }).nullable(),
        available: z.boolean(),
        availableQuantity: z.number().int().nonnegative(),
        unitPrice: z.number().int().nonnegative().nullable(),
        lineTotal: z.number().int().nonnegative().nullable(),
      }),
    ),
    subtotal: z.number().int().nonnegative().nullable(),
  }),
});

const savedWishlistResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    items: z.array(z.object({ productId: z.string(), slug: z.string() })),
  }),
});

async function requestSavedItems(
  path: 'cart' | 'wishlist',
  method: 'GET' | 'PUT',
  csrfToken?: string,
  body?: unknown,
) {
  const response = await fetch(`${API_URL}/customer/auth/${path}`, {
    method,
    credentials: 'include',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload: unknown = await response.json();

  if (!response.ok) {
    const error = errorResponseSchema.safeParse(payload);
    throw new CustomerAuthError(
      error.success && error.data.message
        ? error.data.message
        : `Unable to sync your saved items (HTTP ${response.status}).`,
      response.status,
    );
  }

  return payload;
}

export async function fetchCustomerCart() {
  const payload = await requestSavedItems('cart', 'GET');
  const result = savedCartResponseSchema.safeParse(payload);
  if (!result.success) throw new Error('Your saved shopping bag returned an invalid response.');
  return result.data.data.items.map(({ variantId, quantity }) => ({ variantId, quantity }));
}

export async function replaceCustomerCart(csrfToken: string, items: CartItem[]) {
  const payload = await requestSavedItems('cart', 'PUT', csrfToken, { items });
  const result = savedCartResponseSchema.safeParse(payload);
  if (!result.success) throw new Error('Your saved shopping bag returned an invalid response.');
}

export async function fetchCustomerWishlist() {
  const payload = await requestSavedItems('wishlist', 'GET');
  const result = savedWishlistResponseSchema.safeParse(payload);
  if (!result.success) throw new Error('Your saved wishlist returned an invalid response.');
  return result.data.data.items;
}

export async function replaceCustomerWishlist(csrfToken: string, productIds: string[]) {
  const payload = await requestSavedItems('wishlist', 'PUT', csrfToken, { productIds });
  const result = savedWishlistResponseSchema.safeParse(payload);
  if (!result.success) throw new Error('Your saved wishlist returned an invalid response.');
  return result.data.data.items;
}
