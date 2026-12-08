import react from '@eslint-react/eslint-plugin';
import js from '@eslint/js';
import next from '@next/eslint-plugin-next';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import astro from 'eslint-plugin-astro';
import importX from 'eslint-plugin-import-x';
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    'releases/**',
    'runtime-env/**',
    '**/build/**',
    '**/coverage/**',
    '**/vendor/**',
    '**/.cache/**',
    '**/tmp/**',
    '**/.husky/_/**',
    '**/.next/**',
    '**/.astro/**',
    '**/out/**',
    '**/next-env.d.ts',
    '**/.vercel/**',
    '**/.turbo/**',
    'packages/db/backups/**',
    'packages/db/content/**',
  ]),
  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
  },
  {
    files: ['**/*.config.{js,mjs,cjs,ts,mts,cts}', 'scripts/**/*.{js,mjs,cjs,ts,mts,cts}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/web/**/*.{js,jsx,ts,tsx}'],
    extends: [
      next.configs.recommended,
      next.configs['core-web-vitals'],
      reactHooks.configs.flat.recommended,
      react.configs.recommended,
      jsxA11y.configs.recommended,
      importX.flatConfigs.recommended,
      importX.flatConfigs.typescript,
    ],
    settings: {
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          project: fileURLToPath(new URL('./apps/web/tsconfig.json', import.meta.url)),
        }),
      ],
      'jsx-a11y-x': {
        components: { Link: 'a' },
        polymorphicPropName: 'component',
        polymorphicAllowList: ['Box', 'Typography', 'Stack', 'Paper'],
      },
      next: {
        rootDir: 'apps/web/',
      },
    },
    rules: {
      '@next/next/no-html-link-for-pages': 'off',
    },
  },
  {
    files: ['apps/astro/**/*.astro'],
    extends: [astro.configs['flat/recommended']],
  },
  // Keep Prettier as the sole formatter, after all lint rule sets.
  prettier,
]);
