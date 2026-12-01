import { runEscalationSweep } from './escalationService.js';

const DEFAULT_INTERVAL_MS = 30_000;

let timer: NodeJS.Timeout | null = null;
let isSweeping = false;

async function safeSweep(): Promise<void> {
  if (isSweeping) {
    return;
  }
  isSweeping = true;
  try {
    await runEscalationSweep();
  } catch (err) {
    console.error('[scheduler] sweep failed:', err);
  } finally {
    isSweeping = false;
  }
}

export function startScheduler(intervalMs = DEFAULT_INTERVAL_MS): void {
  if (timer) {
    return;
  }

  // Catch-up sweep on startup
  void safeSweep();

  timer = setInterval(() => {
    void safeSweep();
  }, intervalMs);
  timer.unref();
}

export function stopScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
