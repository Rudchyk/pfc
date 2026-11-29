import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockRejectedValue(new Error('Network is not allowed in component tests.')),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
