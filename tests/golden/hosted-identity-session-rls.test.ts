import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {bootstrapHostedInitialOperator} from '../../scripts/hosted-initial-operator-bootstrap.js';
import {testDatabase} from '../fixtures/database.js';

const migration='20261211000100_identity_session_executor_finalization.sql';
const now=Date.parse('2026-12-11T03:00:00Z');
const approval={approvalId:'PO-D3J-R3-DIAG',tenantId:'a1000000-0000-4000-8000-000000000001',
  tenantName:'Synthetic R3',operatorId:'a1000000-0000-4000-8000-000000000002',
  operatorEmail:'r3@example.invalid',operatorDisplayName:'Synthetic R3',roles:['OPERATOR'] as const,
  readAuthorityMode:'SCOPED' as const,issuer:'https://accounts.google.com',subject:'synthetic-r3-subject'};
const proof={issuer:approval.issuer,subject:approval.subject,verifiedEmail:approval.operatorEmail,
  verifiedAt:new Date(now).toISOString()};
type Db=Awaited<ReturnType<typeof testDatabase>>;
let legacy:Db,db:Db;
const bootstrap=(target:Db)=>bootstrapHostedInitialOperator(target.migrator,approval,proof,{now});

beforeAll(async()=>{
  legacy=await testDatabase({migrationAsNonSuperuser:true,skipSeed:true,stopBeforeMigration:migration});
  db=await testDatabase({migrationAsNonSuperuser:true,skipSeed:true});
  await bootstrap(legacy);await bootstrap(db);
},180_000);
afterAll(async()=>{await legacy?.close();await db?.close();},60_000);

describe('Hosted Identity/Session functions under FORCE RLS',()=>{
  it('reproduces the pre-forward-migration invisible active Operator',async()=>{
    expect((await legacy.admin.query(`select count(*)::int n from factact_private.operator_identities
      where issuer=$1 and subject=$2`,[approval.issuer,approval.subject])).rows[0].n).toBe(1);
    expect((await legacy.runtime.query('select * from factact_private.resolve_identity($1,$2)',
      [approval.issuer,approval.subject])).rowCount).toBe(0);
    await expect(legacy.oidc.query(`select factact_private.create_verified_session($1,$2,$3,$4,$5,$6)`,
      [randomUUID(),approval.tenantId,approval.operatorId,'csrf',approval.issuer,approval.subject]))
      .rejects.toMatchObject({code:'42501'});
  });

  it('resolves, mints, reads, lists, switches and revokes through the bounded executor',async()=>{
    expect((await db.runtime.query('select tenant_id,operator_id from factact_private.resolve_identity($1,$2)',
      [approval.issuer,approval.subject])).rows).toEqual([{
        tenant_id:approval.tenantId,operator_id:approval.operatorId,
      }]);
    expect((await db.runtime.query('select * from factact_private.resolve_identity_contexts($1,$2)',
      [approval.issuer,approval.subject])).rowCount).toBe(1);

    const oldHash='a'.repeat(64),newHash='b'.repeat(64);
    await db.oidc.query(`select factact_private.create_verified_session($1,$2,$3,$4,$5,$6)`,
      [oldHash,approval.tenantId,approval.operatorId,'csrf-old',approval.issuer,approval.subject]);
    expect((await db.runtime.query('select * from factact_private.read_session($1)',[oldHash])).rowCount).toBe(1);
    expect((await db.runtime.query('select * from factact_private.list_session_contexts($1)',[oldHash])).rowCount).toBe(1);
    expect((await db.runtime.query('select * from factact_private.switch_session_context($1,$2,$3,$4)',
      [oldHash,newHash,approval.tenantId,'csrf-new'])).rowCount).toBe(1);
    expect((await db.runtime.query('select * from factact_private.read_session($1)',[oldHash])).rowCount).toBe(0);
    expect((await db.runtime.query('select * from factact_private.read_session($1)',[newHash])).rowCount).toBe(1);
    await db.runtime.query('select factact_private.revoke_session($1)',[newHash]);
    expect((await db.runtime.query('select * from factact_private.read_session($1)',[newHash])).rowCount).toBe(0);
  });

  it('keeps unregistered and inactive identities fail-closed',async()=>{
    expect((await db.runtime.query('select * from factact_private.resolve_identity($1,$2)',
      [approval.issuer,'unregistered'])).rowCount).toBe(0);
    await db.admin.query('update factact.operators set status=\'INACTIVE\' where id=$1',[approval.operatorId]);
    expect((await db.runtime.query('select * from factact_private.resolve_identity($1,$2)',
      [approval.issuer,approval.subject])).rowCount).toBe(0);
  });

  it('finalizes exact owner, RLS and callable boundaries',async()=>{
    const catalog=await db.admin.query(`select count(*)::int owned,
      bool_and(p.prosecdef and 'search_path=pg_catalog'=any(p.proconfig)) safe
      from pg_proc p where p.proowner=to_regrole('factact_identity_executor')`);
    expect(catalog.rows[0]).toEqual({owned:10,safe:true});
    expect((await db.admin.query(`select count(*)::int n from pg_policies where schemaname='factact'
      and policyname='identity_executor_active' and 'factact_identity_executor'=any(roles)`)).rows[0].n).toBe(2);
    await expect(db.runtime.query(`select factact_private.create_verified_session($1,$2,$3,$4,$5,$6)`,
      [randomUUID(),approval.tenantId,approval.operatorId,'csrf',approval.issuer,approval.subject]))
      .rejects.toMatchObject({code:'42501'});
  });
});
