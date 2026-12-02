import { describe, expect, it, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { theme } from '../src/theme/theme.js';
import { routes } from '../src/routes.jsx';
import { apiState } from '../src/api/client.js';

beforeAll(() => {
  apiState.mock = true;
});

function renderAt(path) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

const T = { timeout: 15000 };

describe('route smoke renders with the mock API', () => {
  it('/ renders the storefront landing (Walk the world hero, shop all footwear, link to the G10 in 3D, no canvas)', async () => {
    const { container } = renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: /Walk the world/i }, T)).toBeInTheDocument();
    expect((await screen.findAllByRole('link', { name: /Shop all footwear/i }, T))[0]).toHaveAttribute('href', '/shop');
    expect(screen.getAllByRole('link', { name: /^G10 in 3D/i })[0]).toHaveAttribute('href', '/g10');
    expect(container.querySelector('canvas')).toBeNull();
  });
  it('/g10 renders the story copy when WebGL is missing', async () => {
    renderAt('/g10');
    expect(await screen.findByRole('heading', { level: 1, name: /Explore further/i }, T)).toBeInTheDocument();
  });
  it('/shop lists products', async () => {
    renderAt('/shop');
    expect(await screen.findByRole('heading', { name: 'Shop all' }, T)).toBeInTheDocument();
    expect(await screen.findByText('AX-3', {}, T)).toBeInTheDocument();
  });
  it('/shop banner art is a decorative, size-reserved, responsive image in navy-on-sky', async () => {
    const { container } = renderAt('/shop');
    await screen.findByRole('heading', { name: 'Shop all' }, T);
    const img = container.querySelector('.shop-banner img');
    expect(img).not.toBeNull();
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('srcset')).toMatch(/800w.*1200w.*1800w/);
    expect(img.getAttribute('width')).toBe('1800');
    expect(img.getAttribute('height')).toBe('675');
    expect(getComputedStyle(screen.getByRole('heading', { name: 'Shop all' })).color).toBe('rgb(11, 26, 72)');
  });
  it('/product/g10-401 shows the buy panel and no link out to goldstarshoes.com', async () => {
    renderAt('/product/g10-401');
    expect(await screen.findByRole('button', { name: 'Add to cart' }, T)).toBeInTheDocument();
    // the old 'View on goldstarshoes.com' button must not come back; the footer's mailto: email is fine
    const out = screen
      .queryAllByRole('link', { name: /goldstarshoes\.com/ })
      .filter((a) => !(a.getAttribute('href') || '').startsWith('mailto:'));
    expect(out).toEqual([]);
  });
  it('/product/<unknown slug> is a Not found page, not a blank page', async () => {
    renderAt('/product/no-such-shoe');
    expect(await screen.findByRole('heading', { name: 'Page not found' }, T)).toBeInTheDocument();
  });
  it('/product/<slug> works with capitals and a trailing slash', async () => {
    renderAt('/product/AX-3/');
    expect(await screen.findByRole('button', { name: 'Add to cart' }, T)).toBeInTheDocument();
  });
  it('/shop with junk query params still lists products (no API 400)', async () => {
    renderAt('/shop?category=Not%20A%20Slug&sort=bogus&page=-3.5');
    expect(await screen.findByRole('heading', { name: 'Shop all' }, T)).toBeInTheDocument();
    expect(await screen.findByText('AX-3', {}, T)).toBeInTheDocument();
  });
  it('/shop?category=WOMEN is the Women category', async () => {
    renderAt('/shop?category=WOMEN');
    expect(await screen.findByRole('heading', { name: 'Women' }, T)).toBeInTheDocument();
  });
  it('/login renders', async () => {
    renderAt('/login');
    expect(await screen.findByRole('heading', { name: 'Log in' }, T)).toBeInTheDocument();
  });
  it('/register renders', async () => {
    renderAt('/register');
    expect(await screen.findByRole('heading', { name: 'Create an account' }, T)).toBeInTheDocument();
  });
  it('unknown routes show Not found', async () => {
    renderAt('/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' }, T)).toBeInTheDocument();
  });
  it('guests are redirected from /account to login', async () => {
    renderAt('/account');
    expect(await screen.findByRole('heading', { name: 'Log in' }, T)).toBeInTheDocument();
  });
  it('guests opening /admin are asked to log in', async () => {
    renderAt('/admin/orders');
    expect(await screen.findByRole('heading', { name: 'Log in' }, T)).toBeInTheDocument();
  });
  it('signed-in shoppers see Not found on /admin (the panel is not advertised)', async () => {
    const { mockRequest } = await import('../src/api/mock/index.js');
    await mockRequest('POST', '/auth/login', { email: 'shopper@goldstar.test', password: 'x' });
    try {
      renderAt('/admin/orders');
      expect(await screen.findByRole('heading', { name: 'Page not found' }, T)).toBeInTheDocument();
    } finally {
      await mockRequest('POST', '/auth/logout');
    }
  });
});
