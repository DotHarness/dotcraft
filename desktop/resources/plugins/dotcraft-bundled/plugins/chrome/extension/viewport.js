import { errors } from './errors.js';

const MIN_WIDTH = 240;
const MIN_HEIGHT = 160;
const MAX_SIZE = 4096;

function clamp(value, min, max) {
  return Math.round(Math.min(max, Math.max(min, value)));
}

export function viewportSize(width, height) {
  if (typeof width !== 'number' || typeof height !== 'number' || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw errors.invalidArgument('Browser viewport requires numeric width and height.');
  }
  return { width: clamp(width, MIN_WIDTH, MAX_SIZE), height: clamp(height, MIN_HEIGHT, MAX_SIZE) };
}

export function createViewportState() {
  return { size: undefined, version: 0, chain: Promise.resolve() };
}

export function createViewports(send) {
  function sync(record) {
    const state = record.viewport;
    const version = ++state.version;
    const run = state.chain.then(async () => {
      if (version !== state.version) return;
      if (state.size) {
        await send(record, 'Emulation.setDeviceMetricsOverride', {
          deviceScaleFactor: 1, mobile: false, width: state.size.width, height: state.size.height
        });
      } else {
        await send(record, 'Emulation.clearDeviceMetricsOverride', {});
      }
    });
    state.chain = run.catch(() => {});
    return run;
  }

  return {
    settled: (record) => record.viewport.chain,
    set(record, size) {
      record.viewport.size = size;
      return sync(record);
    },
    reset(record) {
      if (!record.viewport.size) return record.viewport.chain;
      record.viewport.size = undefined;
      return sync(record);
    },
    attached(record) {
      if (record.viewport.size) sync(record).catch(() => {});
    },
    release(record) {
      record.viewport.version += 1;
      record.viewport.size = undefined;
    }
  };
}
