import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { SystemClockModel, type ClockMode, type ISystemClock } from '../models/SystemClock.js';
import { AppError } from '../middleware/errorHandler.js';

const CLOCK_DOC_ID = 'singleton';
const MAX_CACHE_TTL_MS = 1000;

interface CachedClockState {
  mode: ClockMode;
  value: number | null;
  fetchedAtMs: number;
}

let cache: CachedClockState | null = null;

function getCacheTtlMs(): number {
  const configured = getEnv().CLOCK_CACHE_TTL_MS;
  return Math.min(Math.max(configured, 0), MAX_CACHE_TTL_MS);
}

function computeDate(mode: ClockMode, value: number | null, realNowMs: number): Date {
  if (mode === 'fixed' && typeof value === 'number') {
    return new Date(value);
  }
  if (mode === 'offset' && typeof value === 'number') {
    return new Date(realNowMs + value);
  }
  return new Date(realNowMs);
}

function setCache(mode: ClockMode, value: number | null, realNowMs: number): void {
  cache = {
    mode,
    value,
    fetchedAtMs: realNowMs,
  };
}

async function fetchOrInitClockDoc(): Promise<Pick<ISystemClock, 'mode' | 'value'>> {
  const existing = await SystemClockModel.findById(CLOCK_DOC_ID).lean();
  if (existing) {
    return { mode: existing.mode, value: existing.value };
  }

  const created = await SystemClockModel.findOneAndUpdate(
    { _id: CLOCK_DOC_ID },
    {
      $setOnInsert: {
        _id: CLOCK_DOC_ID,
        mode: 'real' as ClockMode,
        value: null,
        updatedAt: new Date(Date.now()),
      },
    },
    { upsert: true, new: true, lean: true },
  );

  return {
    mode: created?.mode ?? 'real',
    value: created?.value ?? null,
  };
}

async function readClockState(): Promise<{ mode: ClockMode; value: number | null }> {
  const realNowMs = Date.now();
  const ttlMs = getCacheTtlMs();

  if (cache && ttlMs > 0 && realNowMs - cache.fetchedAtMs < ttlMs) {
    return { mode: cache.mode, value: cache.value };
  }

  if (mongoose.connection.readyState !== 1) {
    return { mode: 'real', value: null };
  }

  const doc = await fetchOrInitClockDoc();
  setCache(doc.mode, doc.value, Date.now());
  return doc;
}

export const clock = {
  /**
   * Returns the authoritative current time for all business logic.
   * Reads from the shared `systemClock` collection, cached for at most 1 second.
   */
  async now(): Promise<Date> {
    const state = await readClockState();
    return computeDate(state.mode, state.value, Date.now());
  },

  async getState(): Promise<{ mode: ClockMode; value: number | null; now: Date }> {
    const state = await readClockState();
    return {
      mode: state.mode,
      value: state.value,
      now: computeDate(state.mode, state.value, Date.now()),
    };
  },

  async setFixed(date: Date | string | number): Promise<Date> {
    const parsed = date instanceof Date ? date.getTime() : new Date(date).getTime();
    if (!Number.isFinite(parsed)) {
      throw new AppError(400, 'INVALID_DATE', 'Invalid date provided to clock.setFixed');
    }

    const realNowMs = Date.now();
    await SystemClockModel.findOneAndUpdate(
      { _id: CLOCK_DOC_ID },
      {
        $set: {
          mode: 'fixed' as ClockMode,
          value: parsed,
          updatedAt: new Date(realNowMs),
        },
      },
      { upsert: true, new: true, lean: true },
    );

    setCache('fixed', parsed, realNowMs);
    return new Date(parsed);
  },

  async jump(ms: number): Promise<Date> {
    if (!Number.isFinite(ms)) {
      throw new AppError(400, 'INVALID_DURATION', 'Jump duration in ms must be a finite number');
    }

    const realNowMs = Date.now();
    await SystemClockModel.updateOne(
      { _id: CLOCK_DOC_ID },
      {
        $setOnInsert: {
          _id: CLOCK_DOC_ID,
          mode: 'real' as ClockMode,
          value: null,
          updatedAt: new Date(realNowMs),
        },
      },
      { upsert: true },
    );

    const updated = await SystemClockModel.findOneAndUpdate(
      { _id: CLOCK_DOC_ID },
      [
        {
          $set: {
            mode: {
              $cond: [{ $eq: ['$mode', 'fixed'] }, 'fixed', 'offset'],
            },
            value: {
              $cond: [
                { $eq: ['$mode', 'fixed'] },
                { $add: [{ $ifNull: ['$value', realNowMs] }, ms] },
                {
                  $cond: [
                    { $eq: ['$mode', 'offset'] },
                    { $add: [{ $ifNull: ['$value', 0] }, ms] },
                    ms,
                  ],
                },
              ],
            },
            updatedAt: new Date(realNowMs),
          },
        },
      ],
      { new: true, lean: true },
    );

    const mode: ClockMode = updated?.mode ?? 'offset';
    const value: number | null = updated?.value ?? ms;
    setCache(mode, value, Date.now());
    return computeDate(mode, value, Date.now());
  },

  async reset(): Promise<Date> {
    const realNowMs = Date.now();
    await SystemClockModel.findOneAndUpdate(
      { _id: CLOCK_DOC_ID },
      {
        $set: {
          mode: 'real' as ClockMode,
          value: null,
          updatedAt: new Date(realNowMs),
        },
      },
      { upsert: true, new: true, lean: true },
    );

    setCache('real', null, realNowMs);
    return new Date(realNowMs);
  },

  clearCache(): void {
    cache = null;
  },

  /**
   * Pure timestamp-to-Date converter for calendar/date arithmetic modules
   * so `new Date(...)` remains confined to `clock.ts`.
   */
  toDate(ms: number): Date {
    return new Date(ms);
  },
};
