import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const root = fileURLToPath(new URL('../', import.meta.url));
const web = fileURLToPath(new URL('../apps/web/', import.meta.url));
const fixture = fileURLToPath(new URL('../apps/web/src/lint-fixture.tsx', import.meta.url));

test('web lint reports JSX, accessibility, Next.js and import violations', async () => {
  const eslint = new ESLint({ cwd: root });
  const [result] = await eslint.lintText(
    `import missing from './missing-file';
    export function Example() {
      return <><img src="/x.png" /><div aria-invalid="nonsense" />
        {[1].map((n) => <span>{n}</span>)}{missing}</>;
    }`,
    { filePath: fixture },
  );
  const rules = new Map(result.messages.map(({ ruleId, severity }) => [ruleId, severity]));
  for (const rule of [
    '@eslint-react/no-missing-key',
    'jsx-a11y-x/alt-text',
    'jsx-a11y-x/aria-proptypes',
    'import-x/no-unresolved',
  ]) {
    assert.equal(rules.get(rule), 2, rule);
  }
  assert.ok(rules.get('@next/next/no-img-element'));
});

test('web lint resolves aliases from the root and web workspace', async () => {
  for (const cwd of [root, web]) {
    const eslint = new ESLint({ cwd });
    const [result] = await eslint.lintText(
      `import { ThemeSwitcher } from '@/components/layout/ThemeSwitcher';
      export function Example() { return <ThemeSwitcher />; }`,
      { filePath: fixture },
    );
    assert.deepEqual(result.messages, [], cwd);
  }
});

test('web lint plugins do not affect database or root script scope', async () => {
  const eslint = new ESLint({ cwd: root });
  for (const path of ['scripts/env-check.mjs', 'packages/db/src/index.ts']) {
    const config = await eslint.calculateConfigForFile(path);
    assert.ok(config.rules);
    assert.equal(config.rules['jsx-a11y-x/alt-text'], undefined);
    assert.equal(config.rules['@eslint-react/no-missing-key'], undefined);
    assert.equal(config.rules['import-x/no-unresolved'], undefined);
  }
});
