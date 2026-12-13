import { describe, expect, it } from 'vitest';
import { buildD4B3GrantPlan } from '../../scripts/d4b3-grant-plan.js';
import { grantIssueInput, grantRevokeInput } from '../../apps/web/src/server/persistence/scoped-grant-manager.js';

// Fixed synthetic timestamps: tests do not depend on the execution date.
const from = '2026-12-13T06:00:00.000Z';
const until = '2026-12-14T06:00:00.000Z';
const prefix = 'd4b00000-0000-4000-8000-00000000';
const id = (suffix: string) => prefix + suffix;

describe('D4-B3-R3 fixed synthetic grant plan', () => {
  it('creates exactly the approved four grants, with precise scope and operation separation', () => {
    const plan = buildD4B3GrantPlan(from, until);
    const common = {
      actorOperatorId: id('0401'), serviceId: id('0301'),
      contractProfileId: id('0302'), effectiveFrom: from, effectiveUntil: until,
    };
    expect(plan.preparation).toEqual([
      { ...common, requestId: id('0711'), scope: { kind: 'SERVICE' }, objectKind: 'SUPPORT', operations: ['CREATE','UPDATE'], reason: 'D4-B3 synthetic intake only' },
      { ...common, requestId: id('0712'), scope: { kind: 'SERVICE_RECIPIENT', serviceRecipientId: id('0311') }, objectKind: 'REGISTRY', operations: ['READ'], reason: 'D4-B3 synthetic Caller A only' },
      { ...common, requestId: id('0713'), scope: { kind: 'SERVICE_RECIPIENT', serviceRecipientId: id('0312') }, objectKind: 'REGISTRY', operations: ['READ'], reason: 'D4-B3 synthetic Caller B only' },
    ]);
    expect(plan.isolation).toEqual({ ...common, requestId: id('0701'), scope: { kind: 'SERVICE_RECIPIENT', serviceRecipientId: id('0311') }, objectKind: 'SUPPORT', operations: ['READ'], reason: 'D4-B3 Customer A isolation' });
    for (const payload of [...plan.preparation, plan.isolation]) {
      expect(grantIssueInput.safeParse(payload).success).toBe(true);
    }
  });

  it('binds each revoke request to the exact issued Grant ID, with eight unique request IDs', () => {
    const plan = buildD4B3GrantPlan(from, until);
    expect(plan.revocations.preparation).toEqual([
      { grantId: id('0711'), payload: { requestId: id('0721'), reason: 'D4-B3 synthetic intake preparation ended' } },
      { grantId: id('0712'), payload: { requestId: id('0722'), reason: 'D4-B3 synthetic intake preparation ended' } },
      { grantId: id('0713'), payload: { requestId: id('0723'), reason: 'D4-B3 synthetic intake preparation ended' } },
    ]);
    expect(plan.revocations.isolation).toEqual({ grantId: id('0701'), payload: { requestId: id('0702'), reason: 'D4-B3 Customer A isolation acceptance ended' } });
    const revocations = [...plan.revocations.preparation, plan.revocations.isolation];
    for (const item of revocations) expect(grantRevokeInput.safeParse(item.payload).success).toBe(true);
    expect(new Set([...plan.preparation.map(x => x.requestId), plan.isolation.requestId, ...revocations.map(x => x.payload.requestId)]).size).toBe(8);
  });

  it('rebuilds byte-identical payloads for the same fixed approved time window', () => {
    expect(JSON.stringify(buildD4B3GrantPlan(from, until))).toBe(JSON.stringify(buildD4B3GrantPlan(from, until)));
  });

  it('rejects invalid, reversed, zero-duration and over-24-hour windows', () => {
    for (const [start, end] of [
      ['invalid', until], [from, 'invalid'], [until, from], [from, from],
      [from, '2026-12-14T06:00:00.001Z'],
    ] as const) expect(() => buildD4B3GrantPlan(start, end)).toThrow('STOP: INVALID_GRANT_WINDOW');
    expect(() => buildD4B3GrantPlan('2026-12-13', until)).toThrow();
  });
});
