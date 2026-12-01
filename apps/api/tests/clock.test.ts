import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resetEnvCache } from '../src/config/env.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { SystemClockModel } from '../src/models/SystemClock.js';
import { clock } from '../src/services/clock.js';

describe('clock service', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.CLOCK_CACHE_TTL_MS = '1000';
    resetEnvCache();

    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDb(replSet.getUri());
  });

  afterEach(async () => {
    await SystemClockModel.deleteMany({});
    clock.clearCache();
  });

  afterAll(async () => {
    await disconnectDb();
    await replSet.stop();
  });

  it('defaults to real mode and persists singleton document in systemClock collection', async () => {
    const before = Date.now();
    const now = await clock.now();
    const after = Date.now();

    expect(now.getTime()).toBeGreaterThanOrEqual(before - 50);
    expect(now.getTime()).toBeLessThanOrEqual(after + 50);

    const doc = await SystemClockModel.findById('singleton').lean();
    expect(doc).not.toBeNull();
    expect(doc?.mode).toBe('real');
    expect(doc?.value).toBeNull();
  });

  it('setFixed freezes clock.now() at the given timestamp', async () => {
    const target = new Date('2026-12-04T17:00:00+05:30');
    await clock.setFixed(target);

    const first = await clock.now();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await clock.now();

    expect(first.getTime()).toBe(target.getTime());
    expect(second.getTime()).toBe(target.getTime());

    const doc = await SystemClockModel.findById('singleton').lean();
    expect(doc?.mode).toBe('fixed');
    expect(doc?.value).toBe(target.getTime());
  });

  it('jump advances fixed clock and accumulates offset from real mode', async () => {
    const base = new Date('2026-12-04T17:00:00+05:30');
    await clock.setFixed(base);

    const twoDaysMs = 2 * 24 * 60 * 60 * 1000;
    const afterFixedJump = await clock.jump(twoDaysMs);
    expect(afterFixedJump.getTime()).toBe(base.getTime() + twoDaysMs);

    await clock.reset();
    const oneHourMs = 60 * 60 * 1000;
    await clock.jump(oneHourMs);
    await clock.jump(oneHourMs);

    const state = await clock.getState();
    expect(state.mode).toBe('offset');
    expect(state.value).toBe(2 * oneHourMs);

    const nowMs = state.now.getTime();
    const realMs = Date.now();
    expect(nowMs - realMs).toBeGreaterThanOrEqual(2 * oneHourMs - 200);
    expect(nowMs - realMs).toBeLessThanOrEqual(2 * oneHourMs + 200);
  });

  it('reset restores real mode', async () => {
    await clock.setFixed('2025-01-01T00:00:00Z');
    await clock.reset();

    const state = await clock.getState();
    expect(state.mode).toBe('real');
    expect(state.value).toBeNull();
    expect(Math.abs(state.now.getTime() - Date.now())).toBeLessThan(1000);
  });

  it('refreshes cache within at most 1 second across simulated replicas', async () => {
    const t1 = new Date('2026-12-01T10:00:00+05:30').getTime();
    const t2 = new Date('2026-12-08T10:00:00+05:30').getTime();

    await clock.setFixed(t1);
    expect((await clock.now()).getTime()).toBe(t1);

    // Simulate another replica updating MongoDB directly
    await mongoose.connection
      .collection('systemClock')
      .updateOne(
        { _id: 'singleton' as unknown as mongoose.Types.ObjectId },
        { $set: { mode: 'fixed', value: t2, updatedAt: new Date() } },
      );

    // Immediately still cached (< 1s)
    expect((await clock.now()).getTime()).toBe(t1);

    // Wait just over 1s so cache expires
    await new Promise((resolve) => setTimeout(resolve, 1050));
    expect((await clock.now()).getTime()).toBe(t2);
  });

  it('throws on invalid date in setFixed', async () => {
    await expect(clock.setFixed('not-a-valid-date')).rejects.toThrow(/Invalid date/);
  });
});
