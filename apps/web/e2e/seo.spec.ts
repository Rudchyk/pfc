import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const origin = 'https://pfc.example';
const pages = [
  {
    path: '/about',
    title: 'Про Project Foundation Canon',
    description: 'Відтворюваний фундамент вебзастосунків, середовищ, збірки та перевірок.',
  },
  {
    path: '/about/foundation',
    title: 'Вебфундамент',
    description: 'Семантичний інтерфейс, адаптивність, конфігурація та перевірка вебзастосунків.',
  },
];

test('SEO metadata, semantic content, JSON-LD, sitemap and response policy', async ({
  page,
  context,
  baseURL,
  request,
}, testInfo) => {
  const indexable = process.env.PFC_E2E_SEO_INDEXABLE;
  expect(['0', '1']).toContain(indexable);
  const enabled = indexable === '1';
  const local = new URL(baseURL!).origin;
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === local ? route.continue() : route.abort(),
  );
  await page.route('**/api/analytics/config', (route) =>
    route.fulfill({ json: { measurementId: null } }),
  );

  for (const item of pages) {
    // Verify initial server HTML as well as the hydrated browser document.
    const response = await request.get(item.path + '?utm_source=synthetic', { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toMatch(/<head>[\s\S]*?<title>[^<]+<\/title>[\s\S]*?<\/head>/);
    await page.goto(item.path + '?utm_source=synthetic');
    await expect(page).toHaveTitle(item.title + ' | PFC');
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(main.getByRole('heading', { level: 1 })).toHaveText(item.title);
    await expect(main.getByText(item.description, { exact: true })).toBeVisible();
    await expect(main.locator('article h2')).toHaveCount(1);
    await expect(page.locator('head meta[name="description"]')).toHaveAttribute(
      'content',
      item.description,
    );
    await expect(page.locator('head meta[property="og:title"]')).toHaveAttribute(
      'content',
      item.title,
    );
    await expect(page.locator('head meta[property="og:description"]')).toHaveAttribute(
      'content',
      item.description,
    );
    await expect(page.locator('head meta[name="twitter:title"]')).toHaveAttribute(
      'content',
      item.title,
    );
    const robots = page.locator('head meta[name="robots"]');
    const canonical = page.locator('head link[rel="canonical"]');
    const schema = page.locator('script[type="application/ld+json"]');
    if (enabled) {
      const url = origin + item.path;
      await expect(robots).toHaveAttribute('content', 'index, follow');
      await expect(canonical).toHaveCount(1);
      await expect(canonical).toHaveAttribute('href', url);
      await expect(page.locator('head meta[property="og:url"]')).toHaveAttribute('content', url);
      await expect(page.locator('head meta[property="og:image"]')).toHaveAttribute(
        'content',
        origin + '/seo/social-card.png',
      );
      await expect(page.locator('head meta[name="twitter:card"]')).toHaveAttribute(
        'content',
        'summary_large_image',
      );
      await expect(schema).toHaveCount(1);
      expect(JSON.parse((await schema.textContent())!)).toMatchObject({
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: item.title,
        description: item.description,
        url,
        inLanguage: 'uk',
        isPartOf: { '@type': 'WebSite', name: 'Project Foundation Canon' },
      });
    } else {
      await expect(robots).toHaveAttribute('content', 'noindex, follow');
      await expect(canonical).toHaveCount(0);
      await expect(schema).toHaveCount(0);
      await expect(page.locator('head meta[property="og:url"]')).toHaveCount(0);
    }
  }

  for (const path of ['/', '/demo', '/demo/theme', '/about/no-such-topic']) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(path.endsWith('no-such-topic') ? 404 : 200);
    const directives = page.locator('head meta[name="robots"]');
    await expect(directives.first()).toHaveAttribute('content', /noindex/);
    for (const content of await directives.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('content')),
    ))
      expect(content).toContain('noindex');
    if (path.endsWith('no-such-topic')) {
      expect(response?.headers()['x-robots-tag']).toBe('noindex');
      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
        'Сторінку не знайдено',
      );
    }
    await expect(page.locator('head link[rel="canonical"]')).toHaveCount(0);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
  }

  await test.step('SEO documents are reachable from the demo catalog and responsive menu', async () => {
    for (const [path, label, contentType] of [
      ['/robots.txt', 'robots.txt', 'text/plain'],
      ['/sitemap.xml', 'sitemap.xml', 'xml'],
    ]) {
      await page.goto('/demo');
      const catalogLink = page.getByRole('main').getByRole('link', {
        name: new RegExp('^' + label.replace('.', '\\.') + ' '),
      });
      await expect(catalogLink).toBeVisible();
      await expect(catalogLink).toHaveAttribute('href', path);
      const mobile = testInfo.project.name === 'mobile';
      await page
        .getByRole('banner')
        .getByRole('button', {
          name: mobile ? 'Відкрити меню' : 'Демонстрації',
          exact: true,
        })
        .click();
      const menuLink = mobile
        ? page
            .getByRole('navigation', { name: 'Мобільна навігація' })
            .getByRole('link', { name: label, exact: true })
        : page.getByRole('menuitem', { name: label, exact: true });
      await expect(menuLink).toHaveAttribute('href', path);
      const [response] = await Promise.all([
        page.waitForResponse(
          (response) => response.url() === local + path && response.request().isNavigationRequest(),
        ),
        menuLink.click(),
      ]);
      await expect(page).toHaveURL(local + path);
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain(contentType);
    }
  });

  const robots = await request.get('/robots.txt', { maxRedirects: 0 });
  expect(robots.status()).toBe(200);
  expect(robots.headers()['content-type']).toContain('text/plain');
  const rules = await robots.text();
  expect(rules).toContain('User-Agent: *');
  expect(rules).toContain('Allow: /');
  expect(rules).not.toContain('Disallow: /');
  expect(rules.includes('Sitemap: ' + origin + '/sitemap.xml')).toBe(enabled);
  const sitemap = await request.get('/sitemap.xml', { maxRedirects: 0 });
  expect(sitemap.status()).toBe(200);
  expect(sitemap.headers()['content-type']).toContain('xml');
  const xml = await sitemap.text();
  const urls = Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g), (match) => match[1]);
  expect(urls).toEqual(enabled ? pages.map((x) => origin + x.path) : []);
  expect(xml).toContain('http://www.sitemaps.org/schemas/sitemap/0.9');
  const redirect = await request.get('/about-pfc', { maxRedirects: 0 });
  expect(redirect.status()).toBe(308);
  expect(redirect.headers()['location']).toBe('/about');
  expect((await request.get('/api/analytics/config')).headers()['x-robots-tag']).toBe('noindex');
  expect((await request.get('/pwa/offline.html')).headers()['x-robots-tag']).toBe('noindex');
  const image = await request.get('/seo/social-card.png', { maxRedirects: 0 });
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toContain('image/png');
  const bytes = await image.body();
  expect(bytes.readUInt32BE(16)).toBe(1200);
  expect(bytes.readUInt32BE(20)).toBe(630);
});
