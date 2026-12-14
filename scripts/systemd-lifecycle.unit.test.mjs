import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

for (const environment of ['staging', 'production']) {
  test(`web ${environment} accepts graceful SIGTERM without hiding other failures`, () => {
    const unit = readFileSync(
      new URL(`../infra/systemd/pfc-web-${environment}.service`, import.meta.url),
      'utf8',
    );
    const service = unit.split('[Service]\n')[1].split('\n[')[0];
    assert.deepEqual(service.match(/^SuccessExitStatus=.*$/gm), ['SuccessExitStatus=143']);
    assert.deepEqual(service.match(/^KillSignal=.*$/gm), ['KillSignal=SIGTERM']);
    assert.deepEqual(service.match(/^Restart=.*$/gm), ['Restart=on-failure']);
  });
}
