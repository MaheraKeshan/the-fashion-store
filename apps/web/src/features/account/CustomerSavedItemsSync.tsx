import { useEffect, useRef, useState } from 'react';
import { fetchProductBySlug, ProductApiError } from '../catalog/productApi';
import type { CartItem } from '../cart/cartStore';
import { useCartStore } from '../cart/cartStore';
import { useWishlistStore } from '../wishlist/wishlistStore';
import {
  fetchCustomerCart,
  fetchCustomerWishlist,
  replaceCustomerCart,
  replaceCustomerWishlist,
} from './customerSavedItemsApi';
import { useCustomerSession } from './customerSessionContext';

const maximumCartItems = 50;
const maximumWishlistItems = 100;

interface MergeProgress {
  sessionKey: string;
  guestCart: CartItem[];
  guestWishlist: string[];
  cartWritten: boolean;
  wishlistWritten: boolean;
}

function mergeCartItems(savedItems: CartItem[], guestItems: CartItem[]) {
  const items = new Map(savedItems.map((item) => [item.variantId, { ...item }]));
  let omitted = 0;

  for (const guestItem of guestItems) {
    const savedItem = items.get(guestItem.variantId);
    if (savedItem) {
      savedItem.quantity = Math.min(savedItem.quantity + guestItem.quantity, 99);
    } else if (items.size < maximumCartItems) {
      items.set(guestItem.variantId, { ...guestItem });
    } else {
      omitted += 1;
    }
  }

  return { items: [...items.values()], omitted };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapItem: (item: T) => Promise<R>,
) {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex++;
        results[index] = await mapItem(items[index]);
      }
    }),
  );
  return results;
}

async function resolveWishlistSlugs(
  slugs: string[],
  productIdsBySlug: Map<string, string>,
) {
  let unavailable = 0;
  const resolved = await mapWithConcurrency(slugs, 5, async (slug) => {
    const cachedId = productIdsBySlug.get(slug);
    if (cachedId) return { slug, productId: cachedId };

    try {
      const product = await fetchProductBySlug(slug);
      productIdsBySlug.set(slug, product._id);
      return { slug, productId: product._id };
    } catch (cause) {
      if (cause instanceof ProductApiError && cause.status === 404) {
        unavailable += 1;
        return undefined;
      }
      throw cause;
    }
  });

  return {
    items: resolved.filter((item): item is NonNullable<typeof item> => Boolean(item)),
    unavailable,
  };
}

function savedItemsSnapshot(cartItems: CartItem[], wishlistSlugs: string[]) {
  return JSON.stringify([cartItems, wishlistSlugs]);
}

export function CustomerSavedItemsSync() {
  const { session, mergeGuestItems, finishSavedItemsMerge } = useCustomerSession();
  const cartItems = useCartStore((state) => state.items);
  const wishlistSlugs = useWishlistStore((state) => state.slugs);
  const [syncError, setSyncError] = useState('');
  const [syncWarning, setSyncWarning] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const readySessionRef = useRef<string | undefined>(undefined);
  const lastSnapshotRef = useRef('');
  const mergeProgressRef = useRef<MergeProgress | undefined>(undefined);
  const productIdsBySlugRef = useRef(new Map<string, string>());
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveRevisionRef = useRef(0);

  useEffect(() => {
    if (!session) {
      readySessionRef.current = undefined;
      lastSnapshotRef.current = '';
      mergeProgressRef.current = undefined;
      productIdsBySlugRef.current.clear();
      return;
    }

    const sessionKey = session.csrfToken;
    if (readySessionRef.current === sessionKey) return;

    let active = true;
    setSyncError('');
    setSyncWarning('');

    const initialize = async () => {
      const [savedCart, savedWishlist] = await Promise.all([
        fetchCustomerCart(),
        fetchCustomerWishlist(),
      ]);
      if (!active) return;

      productIdsBySlugRef.current = new Map(
        savedWishlist.map(({ productId, slug }) => [slug, productId]),
      );

      let nextCart = savedCart;
      let nextWishlist = savedWishlist;
      let warning = '';

      if (mergeGuestItems) {
        let progress = mergeProgressRef.current;
        if (!progress || progress.sessionKey !== sessionKey) {
          progress = {
            sessionKey,
            guestCart: useCartStore.getState().items.map((item) => ({ ...item })),
            guestWishlist: [...useWishlistStore.getState().slugs],
            cartWritten: false,
            wishlistWritten: false,
          };
          mergeProgressRef.current = progress;
        }

        const mergedCart = progress.cartWritten
          ? { items: savedCart, omitted: 0 }
          : mergeCartItems(savedCart, progress.guestCart);
        const remoteSlugs = new Set(savedWishlist.map((item) => item.slug));
        const guestSlugs = progress.guestWishlist.filter((slug) => !remoteSlugs.has(slug));
        const availableWishlistSlots = Math.max(0, maximumWishlistItems - savedWishlist.length);
        const fittingGuestSlugs = guestSlugs.slice(0, availableWishlistSlots);
        const omittedWishlist = guestSlugs.length - fittingGuestSlugs.length;
        const resolvedGuest = await resolveWishlistSlugs(
          fittingGuestSlugs,
          productIdsBySlugRef.current,
        );
        if (!active) return;

        nextCart = mergedCart.items;
        nextWishlist = [
          ...savedWishlist,
          ...resolvedGuest.items.map(({ productId, slug }) => ({ productId, slug })),
        ];
        warning = [
          mergedCart.omitted > 0 || omittedWishlist > 0
            ? 'Some guest items could not be merged because the account saved-item limit was reached.'
            : '',
          resolvedGuest.unavailable > 0
            ? 'Some guest wishlist pieces are no longer available and were not saved.'
            : '',
        ]
          .filter(Boolean)
          .join(' ');

        if (!progress.cartWritten) {
          await replaceCustomerCart(sessionKey, nextCart);
          progress.cartWritten = true;
        }
        if (!active) return;
        if (!progress.wishlistWritten) {
          await replaceCustomerWishlist(
            sessionKey,
            nextWishlist.map((item) => item.productId),
          );
          progress.wishlistWritten = true;
        }
        if (!active) return;
      }

      const nextCartItems = nextCart.map(({ variantId, quantity }) => ({ variantId, quantity }));
      const nextWishlistSlugs = nextWishlist.map(({ slug }) => slug);
      readySessionRef.current = sessionKey;
      lastSnapshotRef.current = savedItemsSnapshot(nextCartItems, nextWishlistSlugs);
      useCartStore.getState().replaceItems(nextCartItems);
      useWishlistStore.getState().replaceSlugs(nextWishlistSlugs);
      mergeProgressRef.current = undefined;
      setSyncWarning(warning);
      finishSavedItemsMerge();
    };

    void initialize().catch((cause: unknown) => {
      if (active) {
        setSyncError(
          cause instanceof Error ? cause.message : 'Unable to sync your account saved items.',
        );
      }
    });

    return () => {
      active = false;
    };
  }, [session?.csrfToken, mergeGuestItems, retryCount]);

  useEffect(() => {
    if (!session || readySessionRef.current !== session.csrfToken) return;
    const snapshot = savedItemsSnapshot(cartItems, wishlistSlugs);
    if (snapshot === lastSnapshotRef.current) return;

    let active = true;
    const revision = ++saveRevisionRef.current;
    const timeout = window.setTimeout(() => {
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          if (
            !active ||
            readySessionRef.current !== session.csrfToken ||
            revision !== saveRevisionRef.current
          ) {
            return;
          }

          try {
            const resolvedWishlist = await resolveWishlistSlugs(
              wishlistSlugs,
              productIdsBySlugRef.current,
            );
            if (!active || revision !== saveRevisionRef.current) return;
            await Promise.all([
              replaceCustomerCart(session.csrfToken, cartItems),
              replaceCustomerWishlist(
                session.csrfToken,
                resolvedWishlist.items.map((item) => item.productId),
              ),
            ]);
            if (!active || revision !== saveRevisionRef.current) return;

            lastSnapshotRef.current = snapshot;
            setSyncError('');
            setSyncWarning(
              resolvedWishlist.unavailable > 0
                ? 'Some wishlist pieces are no longer available and were not saved.'
                : '',
            );
            if (resolvedWishlist.unavailable > 0) {
              useWishlistStore
                .getState()
                .replaceSlugs(resolvedWishlist.items.map((item) => item.slug));
            }
          } catch (cause) {
            if (active) {
              setSyncError(
                cause instanceof Error ? cause.message : 'Unable to sync your account saved items.',
              );
            }
          }
        });
    }, 350);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [session?.csrfToken, cartItems, wishlistSlugs]);

  if (!syncError && !syncWarning) return null;

  return (
    <aside
      className={`saved-items-sync-notice${syncError ? ' saved-items-sync-error' : ''}`}
      role={syncError ? 'alert' : 'status'}
    >
      <p>{syncError || syncWarning}</p>
      {syncError ? (
        <button type="button" onClick={() => setRetryCount((count) => count + 1)}>
          TRY AGAIN
        </button>
      ) : (
        <button type="button" onClick={() => setSyncWarning('')} aria-label="Dismiss saved items notice">
          DISMISS
        </button>
      )}
    </aside>
  );
}
