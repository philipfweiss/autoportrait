// The clock. One requestAnimationFrame loop advances the plan monotonically;
// forward seeks reuse completed marks, and backward seeks rebuild the masks.

import { drawStroke, drawBloom } from "./brushes.js";

const progress = (t, a, b) => (t < a ? 0 : t >= b ? 1 : (t - a) / (b - a));
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const easeInOut = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

export function createRunner(ctx, plan, compositor, emit) {
  const { groups, captions, dry, total } = plan;
  const done = groups.map(() => 0);
  let rafId = null;
  let start = 0;
  let hasColor = false;
  let tNow = 0;
  let finished = false;
  let captionIdx = -1;

  function targetCtx(g) {
    if (g.kind === "sketch") return compositor.cS;
    return g.clip === "fig" ? compositor.cCF : compositor.cCB;
  }

  /** Draw every mark due by t. Monotonic; seek() resets counters first. */
  function advanceTo(t) {
    const partials = [];
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const dst = targetCtx(g);
      if (g.kind === "sketch") {
        const p = easeInOut(progress(t, g.t0, g.t1));
        const target = Math.floor(p * g.strokes.length);
        while (done[gi] < target) drawStroke(dst, g.strokes[done[gi]++], 1);
        const fraction = p * g.strokes.length - target;
        if (fraction > 0) partials.push([g.strokes[target], fraction]);
      } else {
        const p = easeOut(progress(t, g.t0, g.t1));
        const target = Math.floor(p * g.stamps.length);
        if (target > 0) hasColor = true;
        while (done[gi] < target) drawBloom(dst, g.stamps[done[gi]++]);
      }
    }
    return partials;
  }

  function emitCaptions(t) {
    let idx = -1;
    for (let i = 0; i < captions.length; i++) if (t >= captions[i].t) idx = i;
    if (idx === captionIdx) return;
    captionIdx = idx;
    const caption = captions[idx];
    emit("caption", caption?.text ?? "", caption?.phase ?? null);
  }

  function render(t) {
    if (t < tNow) {
      compositor.reset();
      done.fill(0);
      hasColor = false;
    }
    tNow = t;
    const partials = advanceTo(t);
    compositor.compose(ctx, progress(t, dry[0], dry[1]), partials, hasColor);
    emitCaptions(t);
    emit("progress", t, total);
  }

  function frame(ts) {
    const t = Math.max(tNow, (ts - start) / 1000);
    if (t >= total) {
      finish();
      return;
    }
    rafId = requestAnimationFrame(frame);
    render(t);
  }

  function startClock(t) {
    start = performance.now() - t * 1000;
    rafId = requestAnimationFrame(frame);
  }

  function stopRaf() {
    if (rafId != null) cancelAnimationFrame(rafId);
    rafId = null;
  }

  function finish() {
    if (finished) return;
    finished = true;
    stopRaf();
    tNow = total;
    compositor.compose(ctx, 1, [], true);
    emitCaptions(total);
    emit("progress", total, total);
    emit("finish");
  }

  return {
    get finished() {
      return finished;
    },
    get time() {
      return Math.min(tNow, total);
    },
    get total() {
      return total;
    },
    play() {
      stopRaf();
      finished = false;
      startClock(0);
      render(0);
    },
    pause: stopRaf,
    resume() {
      if (!finished && rafId == null) startClock(tNow);
    },
    seek(t) {
      stopRaf();
      if (t >= total) {
        finish();
        return;
      }
      finished = false;
      render(Math.max(0, t));
    },
    finish,
    dispose: stopRaf,
  };
}
