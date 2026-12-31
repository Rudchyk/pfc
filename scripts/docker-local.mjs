// A remote daemon cannot establish that the mounted bytes and loopback listener
// belong to this machine. Never treat a remote context as a local release runtime.
export function requireLocalDocker(run, env = process.env) {
  const endpoint =
    !env.DOCKER_CONTEXT && env.DOCKER_HOST
      ? env.DOCKER_HOST
      : run(['context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}']);
  if (!/^(unix:\/\/|npipe:\/\/)/.test(endpoint))
    throw new Error('Release verification requires a local Docker daemon.');
}
