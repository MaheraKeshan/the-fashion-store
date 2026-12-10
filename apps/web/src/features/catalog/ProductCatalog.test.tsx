import { useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/testUtils';
import type { Product, ProductGender } from './productApi';
import { ProductCatalog } from './ProductCatalog';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    _id: 'prod-1',
    name: 'Linen Column Dress',
    slug: 'linen-column-dress',
    description: 'Breathable woven linen silhouette.',
    category: { _id: 'cat-1', name: 'Dresses', slug: 'dresses' },
    collections: [{ _id: 'col-1', name: 'Womens Wear', slug: 'womens-wear' }],
    gender: 'women',
    tags: ['linen'],
    images: [{ url: 'https://example.com/dress.jpg', alt: 'Linen Column Dress' }],
    isActive: true,
    isFeatured: true,
    variants: [
      {
        _id: 'var-1',
        sku: 'LCD-M-IVORY',
        size: 'M',
        color: 'Ivory',
        price: 4500,
        stockQuantity: 5,
        isActive: true,
      },
    ],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function CatalogHarness({
  initialGender,
  initialSearch = '',
  layout = 'inline',
}: {
  initialGender?: ProductGender;
  initialSearch?: string;
  layout?: 'inline' | 'collection';
}) {
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [gender, setGender] = useState<ProductGender | undefined>(initialGender);
  const [isPlusSize, setIsPlusSize] = useState(false);

  return (
    <div>
      <label htmlFor="catalog-search">Search</label>
      <input
        id="catalog-search"
        value={searchInput}
        onChange={(event) => setSearchInput(event.target.value)}
      />
      <ProductCatalog
        gender={gender}
        isPlusSize={isPlusSize}
        searchInput={searchInput}
        onSearchInputChange={setSearchInput}
        onGenderChange={setGender}
        onPlusSizeChange={setIsPlusSize}
        layout={layout}
      />
    </div>
  );
}

describe('ProductCatalog', () => {
  it('renders loading state and displays returned products', async () => {
    const products = [
      makeProduct(),
      makeProduct({
        _id: 'prod-2',
        name: 'Tailored Silk Shirt',
        slug: 'tailored-silk-shirt',
        description: 'Relaxed drape in pure silk.',
        variants: [
          {
            _id: 'var-2',
            sku: 'TSS-L-BLACK',
            size: 'L',
            color: 'Black',
            price: 6200,
            stockQuantity: 0,
            isActive: true,
          },
        ],
      }),
    ];

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse({
        success: true,
        data: products,
        pagination: { page: 1, limit: 24, total: 2, totalPages: 1 },
      }),
    );

    renderWithProviders(<CatalogHarness />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading the collection…');
    expect(await screen.findByText('Linen Column Dress')).toBeInTheDocument();
    expect(screen.getByText('Tailored Silk Shirt')).toBeInTheDocument();
    expect(screen.getByText(/4,500/)).toBeInTheDocument();
    expect(screen.getByText('SOLD OUT')).toBeInTheDocument();
    expect(screen.getByText('2 pieces')).toBeInTheDocument();
  });

  it('filters by search query and gender and handles no-results with clear filters', async () => {
    const user = userEvent.setup();
    const dress = makeProduct();
    const mensShirt = makeProduct({
      _id: 'prod-3',
      name: 'Cotton Oxford Shirt',
      slug: 'cotton-oxford-shirt',
      description: 'Crisp cotton weave.',
      gender: 'men',
      variants: [
        {
          _id: 'var-3',
          sku: 'COS-M-WHITE',
          size: 'M',
          color: 'White',
          price: 3900,
          stockQuantity: 4,
          isActive: true,
        },
      ],
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams.get('q')?.toLowerCase() ?? '';
      const gender = url.searchParams.get('gender');

      const all = [dress, mensShirt].filter((item) => {
        if (gender && item.gender !== gender) return false;
        if (q && !item.name.toLowerCase().includes(q)) return false;
        return true;
      });

      return jsonResponse({
        success: true,
        data: all,
        pagination: { page: 1, limit: 24, total: all.length, totalPages: 1 },
      });
    });

    renderWithProviders(<CatalogHarness />);
    expect(await screen.findByText('Linen Column Dress')).toBeInTheDocument();
    expect(screen.getByText('Cotton Oxford Shirt')).toBeInTheDocument();

    // Gender filter
    await user.click(screen.getByRole('button', { name: 'WOMEN' }));
    await waitFor(() => {
      expect(screen.queryByText('Cotton Oxford Shirt')).not.toBeInTheDocument();
    });
    expect(screen.getByText('Linen Column Dress')).toBeInTheDocument();

    // Search matching no products
    await user.type(screen.getByLabelText('Search'), 'nonexistent');
    expect(await screen.findByText('No pieces match your search just yet.')).toBeInTheDocument();

    // Clear filters restores all products
    await user.click(screen.getByRole('button', { name: 'CLEAR FILTERS' }));
    expect(await screen.findByText('Cotton Oxford Shirt')).toBeInTheDocument();
    expect(screen.getByText('Linen Column Dress')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalled();
  });

  it('filters in-stock items locally and surfaces API errors with retry', async () => {
    const user = userEvent.setup();
    const inStock = makeProduct();
    const soldOut = makeProduct({
      _id: 'prod-4',
      name: 'Sold Out Blazer',
      slug: 'sold-out-blazer',
      variants: [
        {
          _id: 'var-4',
          sku: 'SOB-S-NAVY',
          size: 'S',
          color: 'Navy',
          price: 8900,
          stockQuantity: 0,
          isActive: true,
        },
      ],
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ message: 'Catalog temporarily unavailable.' }, 503))
      .mockResolvedValue(
        jsonResponse({
          success: true,
          data: [inStock, soldOut],
          pagination: { page: 1, limit: 24, total: 2, totalPages: 1 },
        }),
      );

    renderWithProviders(<CatalogHarness layout="collection" />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Catalog temporarily unavailable.');

    await user.click(screen.getByRole('button', { name: 'TRY AGAIN' }));
    expect(await screen.findByText('Linen Column Dress')).toBeInTheDocument();
    expect(screen.getByText('Sold Out Blazer')).toBeInTheDocument();

    await user.click(screen.getByLabelText('In stock'));
    expect(screen.queryByText('Sold Out Blazer')).not.toBeInTheDocument();
    expect(screen.getByText('Linen Column Dress')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
