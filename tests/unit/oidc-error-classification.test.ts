import {describe,expect,it} from 'vitest';
import * as oidc from 'openid-client';
import {classifyOidcCallbackError} from '../../apps/web/src/server/auth/oidc.js';

describe('OIDC callback error classification',()=>{
  it('classifies protocol response errors without exposing their contents',()=>{
    const response=new Response(null,{status:400});
    expect(classifyOidcCallbackError(new oidc.ResponseBodyError('failed',{
      cause:{error:'invalid_client'},response}))).toBe('INVALID_CLIENT');
    expect(classifyOidcCallbackError(new oidc.ResponseBodyError('failed',{
      cause:{error:'invalid_grant'},response}))).toBe('INVALID_GRANT');
    expect(classifyOidcCallbackError(new oidc.ResponseBodyError('failed',{
      cause:{error:'redirect_uri_mismatch'},response}))).toBe('REDIRECT_URI_MISMATCH');
  });
  it('classifies known validation and transport failures from the error chain',()=>{
    expect(classifyOidcCallbackError(new Error('wrapper',{cause:
      Object.assign(new Error('unexpected "state" response parameter value'),{code:'OAUTH_INVALID_RESPONSE'})})))
      .toBe('STATE_MISMATCH');
    expect(classifyOidcCallbackError(new Error('wrapper',{cause:
      Object.assign(new Error('unexpected ID Token "nonce" claim value'),{code:'OAUTH_JWT_CLAIM_COMPARISON_FAILED'})})))
      .toBe('NONCE_MISMATCH');
    expect(classifyOidcCallbackError(Object.assign(new Error('operation timed out'),{code:'OAUTH_TIMEOUT'})))
      .toBe('NETWORK_OR_TIMEOUT');
    expect(classifyOidcCallbackError(Object.assign(new Error('claim mismatch'),{
      code:'OAUTH_JWT_CLAIM_COMPARISON_FAILED'}))).toBe('JWT_CLAIM_MISMATCH');
    expect(classifyOidcCallbackError(Object.assign(new Error('timestamp mismatch'),{
      code:'OAUTH_JWT_TIMESTAMP_CHECK_FAILED'}))).toBe('JWT_TIMESTAMP_ERROR');
    expect(classifyOidcCallbackError(Object.assign(new Error('key selection failed'),{
      code:'OAUTH_KEY_SELECTION_FAILED'}))).toBe('JWT_SIGNATURE_ERROR');
  });
  it('never returns error content or credentials',()=>{
    const credential='synthetic-code-token-secret';
    const classified=classifyOidcCallbackError(new Error(credential,{cause:new Error(credential)}));
    expect(classified).toBe('UNKNOWN');
    expect(classified).not.toContain(credential);
  });
  it('fails closed to UNKNOWN',()=>expect(classifyOidcCallbackError(new Error('unclassified'))).toBe('UNKNOWN'));
});
