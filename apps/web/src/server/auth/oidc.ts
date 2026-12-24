import * as oidc from 'openid-client';
import type { Config } from '../config.js';
import type { Identity, LoginTransaction } from '../../../../../packages/application/src/operator-session.js';
import { codeChallengeFromVerifier } from './pkce.js';

export interface IdentityProvider {
  authorizationUrl(login: LoginTransaction): string;
  verifyCallback(url: URL, login: LoginTransaction): Promise<Identity>;
}

export interface GoogleIdentityProvider extends IdentityProvider {
  // For one-shot local administrative proof only; never an application login grant.
  verifyConfirmedEmail(url: URL, login: LoginTransaction, expectedEmail: string): Promise<Identity & { verifiedEmail: string }>;
}

export type OidcCallbackErrorClassification=
  'STATE_MISMATCH'|'NONCE_MISMATCH'|'PKCE_FAILURE'|'INVALID_GRANT'|'INVALID_CLIENT'|
  'REDIRECT_URI_MISMATCH'|'TOKEN_ENDPOINT_ERROR'|'JWT_CLAIM_MISMATCH'|
  'JWT_TIMESTAMP_ERROR'|'JWT_SIGNATURE_ERROR'|'NETWORK_OR_TIMEOUT'|'UNKNOWN';

function errorChain(error:unknown){
  const chain:unknown[]=[];
  for(let current=error;current instanceof Error&&chain.length<5;current=current.cause)chain.push(current);
  return chain;
}

export function classifyOidcCallbackError(error:unknown):OidcCallbackErrorClassification{
  if(error instanceof oidc.ResponseBodyError){
    if(error.error==='invalid_client')return 'INVALID_CLIENT';
    if(error.error==='redirect_uri_mismatch')return 'REDIRECT_URI_MISMATCH';
    if(error.error==='invalid_grant')return 'INVALID_GRANT';
    return 'TOKEN_ENDPOINT_ERROR';
  }
  const chain=errorChain(error);
  const codes=chain.map(item=>item instanceof Error&&'code' in item?String(item.code):'');
  const messages=chain.map(item=>item instanceof Error?item.message:'');
  if(messages.some(message=>message.includes('"state" response parameter')))return 'STATE_MISMATCH';
  if(messages.some(message=>message.includes('ID Token "nonce"')))return 'NONCE_MISMATCH';
  if(messages.some(message=>/pkce|code verifier/i.test(message)))return 'PKCE_FAILURE';
  if(codes.includes('OAUTH_JWT_TIMESTAMP_CHECK_FAILED'))return 'JWT_TIMESTAMP_ERROR';
  if(codes.includes('OAUTH_KEY_SELECTION_FAILED')||
    messages.some(message=>message==='JWT signature verification failed'))return 'JWT_SIGNATURE_ERROR';
  if(codes.includes('OAUTH_JWT_CLAIM_COMPARISON_FAILED'))return 'JWT_CLAIM_MISMATCH';
  if(codes.some(code=>['OAUTH_TIMEOUT','OAUTH_ABORT'].includes(code))||
    messages.some(message=>/timed out|fetch failed|network/i.test(message)))return 'NETWORK_OR_TIMEOUT';
  if(error instanceof oidc.AuthorizationResponseError)return 'TOKEN_ENDPOINT_ERROR';
  return 'UNKNOWN';
}

export function confirmedEmailIdentity(
  claims: { iss?: unknown; sub?: unknown; email?: unknown; email_verified?: unknown },
  expectedIssuer: string,
  expectedEmail: string,
): Identity & { verifiedEmail: string } {
  if (claims.iss !== expectedIssuer || typeof claims.sub !== 'string' || !claims.sub ||
      claims.email_verified !== true || typeof claims.email !== 'string' ||
      claims.email.toLowerCase() !== expectedEmail.toLowerCase()) {
    throw new Error('Google account email is not verified as the approved identity');
  }
  return { issuer: claims.iss, subject: claims.sub, verifiedEmail: expectedEmail };
}

// ADAPT: PPAP src/lib/oidcProvider.ts + src/routes/ssoAuthRoutes.ts.
// Delegate protocol checks to openid-client; map issuer/subject, never email.
export async function createGoogleProvider(config: Config): Promise<GoogleIdentityProvider> {
  const client = await oidc.discovery(new URL(config.issuer), config.clientId, config.clientSecret, undefined, { timeout: 10 });
  oidc.enableNonRepudiationChecks(client);
  async function verifiedClaims(url: URL, login: LoginTransaction) {
    const tokens = await oidc.authorizationCodeGrant(client, url, {
      expectedState: login.state, expectedNonce: login.nonce, pkceCodeVerifier: login.verifier,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims || claims.iss !== config.issuer || !claims.sub) throw new Error('Invalid external identity');
    return claims;
  }
  return {
    authorizationUrl(login) {
      return oidc.buildAuthorizationUrl(client, {
        redirect_uri: config.redirectUri, scope: 'openid email profile',
        state: login.state, nonce: login.nonce,
        code_challenge: codeChallengeFromVerifier(login.verifier), code_challenge_method: 'S256',
      }).href;
    },
    async verifyCallback(url, login) {
      const claims = await verifiedClaims(url, login);
      const verifiedInternalEmail=claims.email_verified===true && claims.hd==='atlib.jp' &&
        typeof claims.email==='string' && /^[^\s@,;<>]+@atlib[.]jp$/i.test(claims.email) ? claims.email.toLowerCase():undefined;
      return { issuer: claims.iss, subject: claims.sub, ...(verifiedInternalEmail?{verifiedInternalEmail}:{}) };
    },
    async verifyConfirmedEmail(url, login, expectedEmail) {
      return confirmedEmailIdentity(await verifiedClaims(url, login), config.issuer, expectedEmail);
    },
  };
}
