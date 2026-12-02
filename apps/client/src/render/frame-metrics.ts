interface FrameSample {
  fps: number;
  p95: number;
  updateMs: number;
  submitMs: number;
  gpuMs: number | null;
}

/** Collect metrics only while the overlay is visible. GPU queries are optional and asynchronous. */
export function createFrameMetrics(context: WebGLRenderingContext | WebGL2RenderingContext) {
  const gl = context instanceof WebGL2RenderingContext ? context : null;
  const timer = gl?.getExtension('EXT_disjoint_timer_query_webgl2');
  const intervals: number[] = [];
  let lastFrame = 0;
  let elapsed = 0;
  let update = 0;
  let submit = 0;
  let query: WebGLQuery | null = null;
  let gpuMs: number | null = null;
  let nextQuery = 0;

  const discardQuery = () => {
    if (query) gl?.deleteQuery(query);
    query = null;
  };

  return {
    beginRender(now: number) {
      if (!gl || !timer || gl.isContextLost()) return false;
      if (query && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
        gpuMs = gl.getParameter(timer.GPU_DISJOINT_EXT)
          ? null
          : Number(gl.getQueryParameter(query, gl.QUERY_RESULT)) / 1e6;
        discardQuery();
      }
      if (query || now < nextQuery) return false;
      nextQuery = now + 500;
      query = gl.createQuery();
      if (!query) return false;
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      return true;
    },
    endRender() {
      if (timer) gl?.endQuery(timer.TIME_ELAPSED_EXT);
    },
    record(now: number, renderStart: number, renderEnd: number, frameEnd: number): FrameSample | null {
      const interval = now - lastFrame;
      const first = lastFrame === 0;
      lastFrame = now;
      if (first || interval > 1000) {
        intervals.length = 0;
        elapsed = update = submit = 0;
        return null;
      }
      intervals.push(interval);
      elapsed += interval;
      update += renderStart - now + frameEnd - renderEnd;
      submit += renderEnd - renderStart;
      if (elapsed < 500) return null;

      intervals.sort((a, b) => a - b);
      const count = intervals.length;
      const sample = {
        fps: count * 1000 / elapsed,
        p95: intervals[Math.ceil(count * 0.95) - 1]!,
        updateMs: update / count,
        submitMs: submit / count,
        gpuMs,
      };
      intervals.length = 0;
      elapsed = update = submit = 0;
      return sample;
    },
    reset() {
      discardQuery();
      intervals.length = 0;
      lastFrame = elapsed = update = submit = nextQuery = 0;
      gpuMs = null;
    },
  };
}
