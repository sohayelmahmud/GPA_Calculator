// Idle prefetch for lazy tab/route chunks, one chunk at a time.
//
// Before this, App and StudentHub each fired all their import()s in a
// single requestIdleCallback: ~15 chunk files (~355 kB) fetched,
// parsed and evaluated back-to-back, which was itself the ~100 ms
// first-open hitch when it landed during a tap or a slide animation.
// One shared queue instead: each chunk starts only after the previous
// one finished evaluating and the main thread is idle again, so no
// single warm-up task can block a frame for long. A tap before its
// chunk is warm still lazy-loads on demand as before.

type Loader = () => Promise<unknown>;

const queue: { loader: Loader; priority: number }[] = [];
const seen = new Set<Loader>();
let scheduled = false;
let deferSince = 0;

// A slide/fade transition keeps the main thread mostly idle, so
// requestIdleCallback happily fires mid-animation and chunk parsing
// then drops frames. Finite animations only: spinners/pulses run
// forever and must not block prefetch.
function animationRunning(): boolean {
  try {
    return document.getAnimations().some(
      (a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity,
    );
  } catch {
    return false;
  }
}

function schedule(): void {
  if (scheduled || queue.length === 0) return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    if (queue.length === 0) return;
    if (animationRunning()) {
      // Transitions end in a few hundred ms; cap the wait so a busy
      // page still warms up eventually.
      if (!deferSince) deferSince = performance.now();
      if (performance.now() - deferSince < 5000) {
        schedule();
        return;
      }
    }
    deferSince = 0;
    // Lowest priority number first (navbar tabs before deep pages).
    queue.sort((a, b) => a.priority - b.priority);
    const next = queue.shift() as { loader: Loader };
    // Next chunk only after this one evaluated + another idle slice.
    void next.loader().catch(() => undefined).finally(schedule);
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    window.setTimeout(run, 250);
  }
}

// Queue loaders with a tap-likelihood priority (lower warms first;
// gaps let App's GPA route slot between StudentHub's tabs even though
// child effects run first). Duplicates (remounts, account switch) are
// ignored. Call after the first screen is usable.
export function prefetchOnIdle(entries: readonly (readonly [number, Loader])[]): void {
  for (const [priority, loader] of entries) {
    if (!seen.has(loader)) {
      seen.add(loader);
      queue.push({ loader, priority });
    }
  }
  schedule();
}
