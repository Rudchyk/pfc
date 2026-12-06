import type { Metadata, MetadataRoute } from 'next';

export const siteName = 'Project Foundation Canon';
export const aboutPage = {
  path: '/about',
  title: 'Про Project Foundation Canon',
  description: 'Відтворюваний фундамент вебзастосунків, середовищ, збірки та перевірок.',
} as const;

export const topics = {
  foundation: {
    path: '/about/foundation',
    title: 'Вебфундамент',
    description: 'Семантичний інтерфейс, адаптивність, конфігурація та перевірка вебзастосунків.',
  },
} as const;

export type PublicPage = typeof aboutPage | (typeof topics)[keyof typeof topics];

export function findTopic(slug: string): PublicPage | undefined {
  return Object.hasOwn(topics, slug) ? topics[slug as keyof typeof topics] : undefined;
}

export const publicPages: readonly PublicPage[] = [aboutPage, ...Object.values(topics)];

export function publicOrigin(env: Readonly<Record<string, string | undefined>>): string | null {
  if (env.SEO_INDEXABLE !== 'true') return null;
  const value = env.SEO_PUBLIC_ORIGIN;
  // Runtime values must be a DNS HTTPS origin, not a URL derived from user headers.
  if (!value || value !== value.trim() || !/^https:\/\/[a-z0-9.-]+\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    const labels = url.hostname.split('.');
    if (
      labels.length < 2 ||
      !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      !/^[a-z][a-z0-9-]*$/.test(labels.at(-1)!) ||
      ['localhost', 'local', 'internal', 'test', 'invalid'].includes(labels.at(-1)!)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export const noIndex: Metadata['robots'] = { index: false, follow: true };

export function publicMetadata(
  page: PublicPage,
  env: Readonly<Record<string, string | undefined>>,
): Metadata {
  const origin = publicOrigin(env);
  const url = origin ? origin + page.path : undefined;
  const image = origin ? origin + '/seo/social-card.png' : undefined;
  const images = image ? [{ url: image, width: 1200, height: 630, alt: siteName }] : undefined;
  return {
    title: page.title,
    description: page.description,
    robots: origin ? { index: true, follow: true } : noIndex,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: 'website',
      siteName,
      locale: 'uk_UA',
      title: page.title,
      description: page.description,
      url,
      images,
    },
    twitter: {
      card: image ? 'summary_large_image' : 'summary',
      title: page.title,
      description: page.description,
      images: image ? [{ url: image, alt: siteName }] : undefined,
    },
  };
}

export function sitemapEntries(
  env: Readonly<Record<string, string | undefined>>,
): MetadataRoute.Sitemap {
  const origin = publicOrigin(env);
  return origin ? publicPages.map(({ path }) => ({ url: origin + path })) : [];
}

export function robotsRules(
  env: Readonly<Record<string, string | undefined>>,
): MetadataRoute.Robots {
  const origin = publicOrigin(env);
  // Crawlers must be able to read noindex. Robots.txt is not access control.
  return {
    rules: { userAgent: '*', allow: '/' },
    ...(origin ? { sitemap: origin + '/sitemap.xml' } : {}),
  };
}

export function structuredData(
  page: PublicPage,
  env: Readonly<Record<string, string | undefined>>,
) {
  const origin = publicOrigin(env);
  if (!origin) return null;
  const url = origin + page.path;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': url + '#webpage',
    url,
    name: page.title,
    description: page.description,
    inLanguage: 'uk',
    isPartOf: {
      '@type': 'WebSite',
      '@id': origin + '/about#website',
      name: siteName,
      url: origin + '/about',
    },
  };
}

// Explicitly escape HTML-sensitive characters in a JSON script context, not HTML entities.
export function serializeJsonLd(value: object): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}
