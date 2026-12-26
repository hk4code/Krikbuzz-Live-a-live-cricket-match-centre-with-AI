import { describe, it, expect } from 'vitest';
import { createInProcessBus, startLeaderElector } from '../server/services/eventBus.js';

describe('G1 Event bus & leader lock', () => {
  it('delivers pub/sub events to all subscribers on the channel', async () => {
    const bus = createInProcessBus();
    const receivedA = [];
    const receivedB = [];

    await bus.subscribe('krikbuzz:events', (raw) => receivedA.push(JSON.parse(raw)));
    await bus.subscribe('krikbuzz:events', (raw) => receivedB.push(JSON.parse(raw)));

    await bus.publish('krikbuzz:events', { type: 'ball', seq: 42 });
    expect(receivedA).toEqual([{ type: 'ball', seq: 42 }]);
    expect(receivedB).toEqual([{ type: 'ball', seq: 42 }]);
    await bus.close();
  });

  it('elects a single leader and fails over when the leader stops', async () => {
    const bus = createInProcessBus();
    const leader1 = startLeaderElector({ bus, lockKey: 'test:leader', ttlMs: 300, renewMs: 80 });
    await new Promise((r) => setTimeout(r, 40));
    expect(leader1.isLeader()).toBe(true);

    const leader2 = startLeaderElector({ bus, lockKey: 'test:leader', ttlMs: 300, renewMs: 80 });
    await new Promise((r) => setTimeout(r, 40));
    expect(leader2.isLeader()).toBe(false);

    // Stopping leader1 releases the lock so leader2 takes over on next beat
    await leader1.stop();
    await new Promise((r) => setTimeout(r, 150));
    expect(leader2.isLeader()).toBe(true);

    await leader2.stop();
    await bus.close();
  });
});
