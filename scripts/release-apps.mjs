import { resolveRuntimeDatabase } from '../packages/db/src/runtime-target.ts';

// Only applications with an approved build and runtime artifact contract belong here.
const applications = {
  web: {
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
      return { ...env, DATABASE_URL: target.url };
    },
    runtimeKeys: [
      'DATABASE_URL',
      'TEST_ROOT_RUNTIME_VAR',
      'TEST_WEB_RUNTIME_VAR',
      'NEXT_TEST_WEB_VAR',
      'GA4_MEASUREMENT_ID',
    ],
    smokeEnv: {
      SMOKE_MODE: '1',
      TEST_ROOT_RUNTIME_VAR: 'smoke-root',
      TEST_WEB_RUNTIME_VAR: 'smoke-web',
      NEXT_TEST_WEB_VAR: 'smoke-next',
    },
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
