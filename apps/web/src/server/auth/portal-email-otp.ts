// ADAPT: Secure Guard f96ec2a31db0838fe7a11534f6ae4cfba25828b8
// src/services/secureGuardMfa.ts + SecureGuardIdentityService.deliverEmail.
// OTP primitives only. No route, database credential, Session or Authority grant.
import * as crypto from 'node:crypto';

export const PORTAL_EMAIL_OTP_TTL_MS = 10 * 60 * 1000;
export const PORTAL_EMAIL_OTP_MAX_FAILURES = 5;
export const PORTAL_EMAIL_OTP_RESEND_INTERVAL_MS = 60 * 1000;
export const PORTAL_EMAIL_OTP_MAX_SENDS = 3;
export const PORTAL_EMAIL_OTP_CHALLENGE_BYTES = 32;

const hashShape = /^[a-f0-9]{64}$/;
const otpShape = /^[0-9]{6}$/;
// Stable, independently generated external identity subject, not email or Operator ID.
const subjectShape = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function requirePepper(base64: string | undefined): Buffer {
  if (!base64 || !/^[A-Za-z0-9+/]{43}=$/.test(base64)) {
    throw new Error('PORTAL_EMAIL_OTP_SECRET_UNAVAILABLE');
  }
  const decoded = Buffer.from(base64, 'base64');
  if (decoded.length !== 32 || decoded.toString('base64') !== base64) {
    throw new Error('PORTAL_EMAIL_OTP_SECRET_UNAVAILABLE');
  }
  return decoded;
}

export function hashPortalOtpChallenge(token: string): string {
  if (!hashShape.test(token)) throw new Error('INVALID_PORTAL_EMAIL_OTP_CHALLENGE');
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function createPortalOtpChallenge(now = Date.now()): {
  token: string; tokenHash: string; expiresAt: Date;
} {
  if (!Number.isSafeInteger(now) || now < 0 ||
      now > 8_640_000_000_000_000 - PORTAL_EMAIL_OTP_TTL_MS) {
    throw new Error('INVALID_PORTAL_EMAIL_OTP_TIME');
  }
  const token = crypto.randomBytes(PORTAL_EMAIL_OTP_CHALLENGE_BYTES).toString('hex');
  return {
    token, tokenHash: hashPortalOtpChallenge(token),
    expiresAt: new Date(now + PORTAL_EMAIL_OTP_TTL_MS),
  };
}

export class PortalEmailOtpCrypto {
  private readonly otpPepper: Buffer;
  constructor(pepper: string | undefined) {
    // Dedicated FACTACT key; never reuse Secure Guard's actual key.
    this.otpPepper = requirePepper(pepper);
  }

  generateEmailOtp(): string {
    return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  emailOtpHmac(subject: string, challengeHash: string, otp: string): string {
    if (!subjectShape.test(subject) || !hashShape.test(challengeHash) || !otpShape.test(otp)) {
      throw new Error('INVALID_PORTAL_EMAIL_OTP_INPUT');
    }
    return crypto.createHmac('sha256', this.otpPepper)
      .update(`${subject}|${challengeHash}|${otp}`, 'utf8').digest('hex');
  }

  matchesEmailOtp(subject: string, challengeHash: string, otp: string, expected: string): boolean {
    if (!subjectShape.test(subject) || !hashShape.test(challengeHash) ||
        !hashShape.test(expected) || !otpShape.test(otp)) return false;
    return crypto.timingSafeEqual(
      Buffer.from(this.emailOtpHmac(subject, challengeHash, otp), 'hex'),
      Buffer.from(expected, 'hex'),
    );
  }
}

export interface PortalOtpReservation {
  subject: string;
  // Returned only by the locked DB reservation against a preapproved invite/identity.
  // The HTTP caller must never select the recipient for this send.
  deliveryAddress: string;
  sendCount: number;
}

export interface PortalOtpDeliveryStore {
  // Atomic reservation: lock active identity and challenge, require TTL,
  // account-wide and challenge rate limits; invalidate prior HMAC, reserve slot.
  // NULL HMAC remains on uncertain or failed external SMTP.
  reserveEmailOtp(challengeHash: string): Promise<PortalOtpReservation | null>;
  // Confirm only the same reserved send count, active unexpired identity/challenge,
  // HMAC NULL and failed attempts below limit; no TTL extension.
  confirmEmailOtp(subject: string, challengeHash: string,
    otpHmac: string, reservedSendCount: number): Promise<boolean>;
}

export type SendPortalOtp = (recipient: string, code: string) => Promise<void>;

// This is the actual send sequence for the future server adapter, not a
// session-mint path. Return classification is INTERNAL ONLY; HTTP start/resend
// responses must not reveal whether an invited address exists or was sent mail.
export async function deliverPortalEmailOtp(
  store: PortalOtpDeliveryStore, otpCrypto: PortalEmailOtpCrypto,
  challengeHash: string, send: SendPortalOtp,
): Promise<'confirmed' | 'denied' | 'unconfirmed'> {
  if (!hashShape.test(challengeHash)) return 'denied';
  let reservation: PortalOtpReservation | null;
  try { reservation = await store.reserveEmailOtp(challengeHash); }
  catch { return 'unconfirmed'; }
  if (!reservation) return 'denied';

  if (!subjectShape.test(reservation.subject) ||
      !Number.isInteger(reservation.sendCount) ||
      reservation.sendCount < 1 || reservation.sendCount > PORTAL_EMAIL_OTP_MAX_SENDS ||
      // Defense-in-depth: one canonical address only. DB and SMTP adapter must
      // validate with the existing email validation contract before this point.
      typeof reservation.deliveryAddress !== 'string' ||
      !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(reservation.deliveryAddress) ||
      /["\\()\x00-\x1f\x7f]/.test(reservation.deliveryAddress)) {
    return 'unconfirmed';
  }

  const otp = otpCrypto.generateEmailOtp();
  const hmac = otpCrypto.emailOtpHmac(reservation.subject, challengeHash, otp);
  try {
    await send(reservation.deliveryAddress, otp);
    // No auto retry. An ambiguous SMTP result or DB confirmation failure
    // must never be reported as delivered by the route.
    return await store.confirmEmailOtp(reservation.subject, challengeHash,
      hmac, reservation.sendCount) ? 'confirmed' : 'unconfirmed';
  } catch {
    // Do not propagate SMTP/SQL detail (may include recipient, code or credentials).
    return 'unconfirmed';
  }
}
