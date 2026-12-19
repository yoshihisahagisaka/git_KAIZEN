/** D4-B3-R3: fixed, synthetic-only grant payloads. No network, DB or IAM action. */
import {
  grantIssueInput, grantRevokeInput,
  type GrantIssueInput, type GrantRevokeInput,
} from '../apps/web/src/server/persistence/scoped-grant-manager.js';

export const d4b3Ids = {
  reception: 'd4b00000-0000-4000-8000-000000000401',
  service: 'd4b00000-0000-4000-8000-000000000301',
  contract: 'd4b00000-0000-4000-8000-000000000302',
  recipientA: 'd4b00000-0000-4000-8000-000000000311',
  recipientB: 'd4b00000-0000-4000-8000-000000000312',
} as const;

export const d4b3RequestIds = {
  T01: { issue: 'd4b00000-0000-4000-8000-000000000711', revoke: 'd4b00000-0000-4000-8000-000000000721' },
  T02: { issue: 'd4b00000-0000-4000-8000-000000000712', revoke: 'd4b00000-0000-4000-8000-000000000722' },
  T03: { issue: 'd4b00000-0000-4000-8000-000000000713', revoke: 'd4b00000-0000-4000-8000-000000000723' },
  R01: { issue: 'd4b00000-0000-4000-8000-000000000701', revoke: 'd4b00000-0000-4000-8000-000000000702' },
} as const;

export interface D4B3Revocation {
  grantId: string;
  payload: GrantRevokeInput;
}
export interface D4B3GrantPlan {
  preparation: [GrantIssueInput, GrantIssueInput, GrantIssueInput];
  isolation: GrantIssueInput;
  revocations: {
    preparation: [D4B3Revocation, D4B3Revocation, D4B3Revocation];
    isolation: D4B3Revocation;
  };
}

/** Capture and approve the actual window once. Persist the returned plan in
 * the existing protected execution record; identical retries reuse it verbatim.
 * The caller must check the window is currently effective before issuing.
 * This function deliberately does not read Date.now(), credentials or sessions.
 */
export function buildD4B3GrantPlan(
  effectiveFrom: string,
  effectiveUntil: string,
): D4B3GrantPlan {
  const start = Date.parse(effectiveFrom);
  const end = Date.parse(effectiveUntil);
  if (!Number.isFinite(start) || !Number.isFinite(end) ||
      end <= start || end - start > 24 * 60 * 60 * 1000) {
    throw new Error('STOP: INVALID_GRANT_WINDOW');
  }

  const common = {
    actorOperatorId: d4b3Ids.reception,
    serviceId: d4b3Ids.service,
    contractProfileId: d4b3Ids.contract,
    effectiveFrom,
    effectiveUntil,
  };
  const preparation: D4B3GrantPlan['preparation'] = [
    grantIssueInput.parse({
      ...common,
      requestId: d4b3RequestIds.T01.issue,
      scope: { kind: 'SERVICE' },
      objectKind: 'SUPPORT', operations: ['CREATE', 'UPDATE'],
      reason: 'D4-B3 synthetic intake only',
    }),
    grantIssueInput.parse({
      ...common,
      requestId: d4b3RequestIds.T02.issue,
      scope: { kind: 'SERVICE_RECIPIENT', serviceRecipientId: d4b3Ids.recipientA },
      objectKind: 'REGISTRY', operations: ['READ'],
      reason: 'D4-B3 synthetic Caller A only',
    }),
    grantIssueInput.parse({
      ...common,
      requestId: d4b3RequestIds.T03.issue,
      scope: { kind: 'SERVICE_RECIPIENT', serviceRecipientId: d4b3Ids.recipientB },
      objectKind: 'REGISTRY', operations: ['READ'],
      reason: 'D4-B3 synthetic Caller B only',
    }),
  ];
  const isolation = grantIssueInput.parse({
    ...common,
    requestId: d4b3RequestIds.R01.issue,
    scope: { kind: 'SERVICE_RECIPIENT', serviceRecipientId: d4b3Ids.recipientA },
    objectKind: 'SUPPORT', operations: ['READ'],
    reason: 'D4-B3 Customer A isolation',
  });
  const revoke = (key: keyof typeof d4b3RequestIds, reason: string): D4B3Revocation => ({
    grantId: d4b3RequestIds[key].issue,
    payload: grantRevokeInput.parse({ requestId: d4b3RequestIds[key].revoke, reason }),
  });
  return {
    preparation,
    isolation,
    revocations: {
      preparation: [
        revoke('T01', 'D4-B3 synthetic intake preparation ended'),
        revoke('T02', 'D4-B3 synthetic intake preparation ended'),
        revoke('T03', 'D4-B3 synthetic intake preparation ended'),
      ],
      isolation: revoke('R01', 'D4-B3 Customer A isolation acceptance ended'),
    },
  };
}
