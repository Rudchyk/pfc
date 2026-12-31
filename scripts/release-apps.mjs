import { resolveRuntimeDatabase } from '../packages/db/src/runtime-target.ts';

// Reserved origin for isolated loopback verification; never a live deployment.
const seoPreviewEnv = {
  SEO_PUBLIC_ORIGIN: 'https://pfc.example',
  SEO_INDEXABLE: 'true',
};

// Only applications with an approved build and runtime artifact contract belong here.
const applications = {
  web: {
    kind: 'node',
    name: 'web',
    workspace: '@pfc/web',
    buildOutput: 'apps/web/.next/standalone',
    artifactName: 'web-standalone.tar.gz',
    entrypoint: 'apps/web/server.js',
    requiredDirectories: ['apps/web/public', 'apps/web/.next/static'],
    internalPort: 3000,
    defaultPort: 3017,
    prepareRuntime: (env) => {
      const target = resolveRuntimeDatabase(env, true);
      if (env.GA4_MEASUREMENT_ID && env.GA4_MEASUREMENT_ID !== 'G-PFCDEMO01')
        throw new Error('Only the dummy GA4 ID is permitted in local release runners.');
      if (!target) throw new Error('Explicit runtime configuration requires DATABASE_URL.');
      const seoDisabled =
        !env.SEO_PUBLIC_ORIGIN && ['', 'false', undefined].includes(env.SEO_INDEXABLE);
      const seoPreview =
        target.name === 'pfc_staging_test' &&
        env.SEO_PUBLIC_ORIGIN === seoPreviewEnv.SEO_PUBLIC_ORIGIN &&
        env.SEO_INDEXABLE === seoPreviewEnv.SEO_INDEXABLE;
      if (!seoDisabled && !seoPreview)
        throw new Error(
          'Only disabled SEO or the reserved SEO preview in staging-test is permitted locally.',
        );
      return { ...env, DATABASE_URL: target.url };
    },
    runtimeKeys: [
      'DATABASE_URL',
      'TEST_ROOT_RUNTIME_VAR',
      'TEST_WEB_RUNTIME_VAR',
      'NEXT_TEST_WEB_VAR',
      'GA4_MEASUREMENT_ID',
      'SEO_PUBLIC_ORIGIN',
      'SEO_INDEXABLE',
    ],
    smokeEnv: {
      SMOKE_MODE: '1',
      TEST_ROOT_RUNTIME_VAR: 'smoke-root',
      TEST_WEB_RUNTIME_VAR: 'smoke-web',
      NEXT_TEST_WEB_VAR: 'smoke-next',
    },
  },
  astro: {
    kind: 'static',
    name: 'astro',
    workspace: '@pfc/astro',
    buildOutput: 'apps/astro/dist',
    artifactName: 'astro-static.tar.gz',
    documentRoot: 'site',
    internalPort: 8080,
    defaultPort: 4323,
    requiredFiles: [
      'index.html',
      'about/index.html',
      '404.html',
      'favicon.svg',
      'apple-touch-icon.png',
      'robots.txt',
    ],
  },
};

export function releaseApp(name = 'web') {
  if (!Object.hasOwn(applications, name)) {
    throw new Error(
      'Unsupported Linux release application. Supported: ' + Object.keys(applications).join(', '),
    );
  }
  return applications[name];
}
