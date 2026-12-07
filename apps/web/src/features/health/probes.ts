const headers = { 'Cache-Control': 'no-store' };

export function liveResponse() {
  return Response.json({ status: 'live' }, { headers });
}

// Share one in-flight check; briefly reuse the result to bound connection churn.
export function createReadinessProbe(check: () => Promise<boolean>, now = Date.now) {
  let pending: Promise<boolean> | undefined;
  let previous: { ready: boolean; expires: number } | undefined;
  return async () => {
    if (previous && now() < previous.expires) return previous.ready;
    pending ??= Promise.resolve()
      .then(check)
      .catch(() => false)
      .then((ready) => {
        previous = { ready, expires: now() + 1000 };
        return ready;
      })
      .finally(() => {
        pending = undefined;
      });
    // Bound HTTP latency even if a dependency or its cleanup stalls. Keep the
    // original check in flight until it settles; do not start another connection.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), 2000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

export async function readyResponse(probe: () => Promise<boolean>) {
  const ready = await probe().catch(() => false);
  return Response.json(
    { status: ready ? 'ready' : 'not_ready' },
    { status: ready ? 200 : 503, headers },
  );
}
