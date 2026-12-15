// PFC reference policy. Transfer budgets in bytes, approved against the 2026-12-05 baseline.
export const routes = ['/', '/demo', '/demo/theme'];
export const profiles = ['mobile', 'desktop'];
export const repetitions = 3;
export const scores = {
  performance: { target: 90, minimum: 80 },
  accessibility: { target: 95, minimum: 90 },
};
export const diagnosticLimits = {
  'largest-contentful-paint': 2500,
  'total-blocking-time': 200,
  'cumulative-layout-shift': 0.1,
};

export const transferBudgets = {
  '/': { script: 300 * 1024, stylesheet: 5 * 1024, total: 320 * 1024 },
  '/demo': { script: 275 * 1024, stylesheet: 5 * 1024, total: 300 * 1024 },
  '/demo/theme': { script: 275 * 1024, stylesheet: 5 * 1024, total: 300 * 1024 },
};

// Apply SEO score thresholds only to deliberately indexable routes.
export const seoScores = { target: 95, minimum: 90 };
export const seoRoutes = ['/about', '/about/foundation'];

// Independent static reference policy: owner-approved on 2026-12-15
// against the measured Astro Linux release baseline. Not a universal Astro budget.
const astroTransferBudget = { script: 0, stylesheet: 0, total: 8 * 1024 };
export const astroPolicy = {
  mode: 'enforced',
  routes: ['/', '/about/'],
  repetitions,
  indexable: false,
  scores: {
    performance: { target: 95, minimum: 90 },
    accessibility: { target: 100, minimum: 95 },
  },
  diagnosticLimits: {
    'largest-contentful-paint': 1000,
    'total-blocking-time': 100,
    'cumulative-layout-shift': 0.05,
  },
  transferBudgets: {
    '/': astroTransferBudget,
    '/about/': astroTransferBudget,
  },
};
