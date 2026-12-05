// PFC reference policy. Adopt route-specific budgets only after measuring the baseline.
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
