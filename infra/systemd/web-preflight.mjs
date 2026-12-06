import process from 'node:process';
import { URL } from 'node:url';

// This guard checks configuration, not database connectivity. Never print env values.
function validate(env, target) {
  const database =
    target === 'production' ? 'pfc_prod' : target === 'staging' ? 'pfc_staging' : null;
  if (!database) return 'Select an explicit approved deployment environment.';
  if (env.NODE_ENV !== 'production') return 'NODE_ENV must be production.';
  if (env.HOSTNAME !== '127.0.0.1') return 'HOSTNAME must be 127.0.0.1.';
  const port = Number(env.PORT);
  if (
    !/^[1-9][0-9]*$/.test(env.PORT ?? '') ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535
  )
    return 'PORT must be an explicit unprivileged TCP port.';
  if (env.SMOKE_MODE !== undefined) return 'SMOKE_MODE is not allowed in a deployed service.';
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== `/${database}` ||
      !decodeURIComponent(url.username) ||
      !decodeURIComponent(url.password) ||
      decodeURIComponent(url.username).includes('\0') ||
      decodeURIComponent(url.password).includes('\0') ||
      url.port === '0' ||
      url.search ||
      url.hash
    )
      throw new Error();
  } catch {
    return 'DATABASE_URL must identify the approved local database for this environment.';
  }
  return undefined;
}

const error = validate(process.env, process.argv[2]);
if (error) {
  process.stderr.write(`PFC web preflight: ${error}\n`);
  process.exitCode = 78;
}
