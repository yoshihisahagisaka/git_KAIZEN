import {describe,expect,it} from 'vitest';
import {
  hostedAdditionalOperatorArtifacts,
  parseHostedAdditionalOperatorApproval,
  selectIdentityVerificationMode,
} from '../../scripts/verify-google-identity.js';

const approval={
  approvalId:'PO-D4B3-RECEPTION-20261213',tenantId:'11111111-1111-4111-8111-111111111111',
  operatorId:'d4b00000-0000-4000-8000-000000000401',operatorEmail:'test@atlib.jp',
  operatorDisplayName:'SONIX D4-B Reception',requestPortalOnly:false,readAuthorityMode:'SCOPED' as const,
  roles:[] as [],issuer:'https://accounts.google.com' as const,
  approvedByOperatorId:'22222222-2222-4222-8222-222222222222',
};

describe('Hosted additional Operator identity proof',()=>{
  it('selects exactly one mode and rejects combined administrative modes',()=>{
    expect(selectIdentityVerificationMode(['--hosted-additional-operator'])).toBe('hosted-additional-operator');
    expect(()=>selectIdentityVerificationMode(['--hosted-additional-operator','--scoped-grant-approver'])).toThrow();
    expect(()=>selectIdentityVerificationMode(['--hosted-initial-operator','--scoped-grant-approver'])).toThrow();
  });

  it('requires a strict fixed approval record',()=>{
    expect(parseHostedAdditionalOperatorApproval(approval).operatorEmail).toBe('test@atlib.jp');
    expect(()=>parseHostedAdditionalOperatorApproval({...approval,subject:'precomputed'})).toThrow();
    expect(()=>parseHostedAdditionalOperatorApproval({...approval,approvalId:''})).toThrow();
    expect(()=>parseHostedAdditionalOperatorApproval({...approval,operatorId:'not-a-uuid'})).toThrow();
  });

  it('binds the verified issuer, subject and approved email to separate bootstrap artifacts',()=>{
    const result=hostedAdditionalOperatorArtifacts(approval,{
      issuer:'https://accounts.google.com',subject:'verified-subject',verifiedEmail:'TEST@ATLIB.JP',
    },'2026-12-13T00:00:00.000Z');
    expect(result.proof).toEqual({issuer:'https://accounts.google.com',subject:'verified-subject',
      verifiedEmail:'TEST@ATLIB.JP',verifiedAt:'2026-12-13T00:00:00.000Z'});
    expect(result.bootstrapApproval).toEqual({...approval,subject:'verified-subject'});
  });

  it('rejects a different verified email or issuer',()=>{
    expect(()=>hostedAdditionalOperatorArtifacts(approval,{issuer:'https://accounts.google.com',
      subject:'verified-subject',verifiedEmail:'other@atlib.jp'},new Date().toISOString())).toThrow();
    expect(()=>hostedAdditionalOperatorArtifacts(approval,{issuer:'https://issuer.invalid',
      subject:'verified-subject',verifiedEmail:'test@atlib.jp'},new Date().toISOString())).toThrow();
  });
});
