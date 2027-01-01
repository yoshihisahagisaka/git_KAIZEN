import {readFile} from 'node:fs/promises';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {assertOidcSessionMinterRole,assertRuntimeRole} from '../../apps/web/src/server/persistence/database.js';
import {assertSchemaReady} from '../../apps/web/src/server/persistence/schema-ready.js';
import {testDatabase} from '../fixtures/database.js';
import {installedReadback,readAclLedger} from '../../scripts/cloud-sql-migration-runner.js';

const finalization='20261205000100_executor_function_acl_finalization.sql';
const executors=['factact_registry_executor','factact_device_executor',
  'factact_initial_import_executor','factact_contact_executor'];

async function aclSummary(db:Awaited<ReturnType<typeof testDatabase>>){
  return (await db.admin.query(`select
    count(*)::integer owned,
    count(*) filter(where has_function_privilege('public',p.oid,'EXECUTE'))::integer public_execute,
    count(*) filter(where has_function_privilege('factact_runtime',p.oid,'EXECUTE'))::integer runtime_execute
    from pg_proc p where p.proowner=any($1::regrole[])`,[executors])).rows[0];
}

describe('D2-C Executor function ACL atomic finalization',()=>{
  let db:Awaited<ReturnType<typeof testDatabase>>;
  beforeAll(async()=>{db=await testDatabase({migrationAsNonSuperuser:true});},60_000);
  afterAll(async()=>{await db?.close();},60_000);

  it('applies all 82 migrations with a non-superuser and leaves exact startup boundaries',async()=>{
    expect(await aclSummary(db)).toEqual({owned:68,public_execute:0,runtime_execute:37});
    await assertRuntimeRole(db.runtime);
    await assertOidcSessionMinterRole(db.oidc);
    await assertSchemaReady(db.runtime);
    expect((await db.admin.query(`select count(*)::integer total,
      count(*) filter(where relrowsecurity and relforcerowsecurity)::integer forced
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='factact' and c.relkind='r'`)).rows)
      .toEqual([{total:62,forced:62}]);
  });

  it('denies Runtime access to Executor private helpers and internal functions',async()=>{
    await expect(db.runtime.query(`select factact_private.initial_import_name_key('unsafe')`))
      .rejects.toMatchObject({code:'42501'});
    await expect(db.runtime.query(`select factact_private.contact_add_numbers(array['1'])`))
      .rejects.toMatchObject({code:'42501'});
    await expect(db.runtime.query(`select factact.record_support_device_field_observation(
      gen_random_uuid(),gen_random_uuid(),'{}'::jsonb)`)).rejects.toMatchObject({code:'42501'});
    await expect(db.runtime.query('set role factact_device_executor'))
      .rejects.toMatchObject({code:'42501'});
    expect((await db.admin.query(`select count(*)::integer n from pg_proc p
      where p.proowner=any($1::regrole[])
        and has_function_privilege('factact_oidc_session_minter',p.oid,'EXECUTE')`,
      [executors])).rows).toEqual([{n:0}]);
  });

  it('repairs an already-applied 72-migration database without replaying history',async()=>{
    const legacy=await testDatabase({stopBeforeMigration:finalization,skipSeed:true,
      migrationAsNonSuperuser:true});
    try{
      expect(await aclSummary(legacy)).toEqual({owned:49,public_execute:31,runtime_execute:38});
      const incomplete='Database migrations are incomplete. Run npm run db:migrate for the local database before starting FACTACT.';
      await expect(assertSchemaReady(legacy.runtime)).rejects.toThrow(incomplete);
      const sql=await readFile(`supabase/migrations/${finalization}`,'utf8');
      await legacy.migrator.query(sql);
      expect(await aclSummary(legacy)).toEqual({owned:49,public_execute:0,runtime_execute:27});
      await assertRuntimeRole(legacy.runtime);
      await assertOidcSessionMinterRole(legacy.oidc);
      // The ACL repair at migration 73 must not bypass the current schema gate.
      await expect(assertSchemaReady(legacy.runtime)).rejects.toThrow(incomplete);
      for(const name of [
        '20261211000100_identity_session_executor_finalization.sql',
        '20261212000100_grant_executor_finalization.sql',
        '20261219000100_portal_email_identity.sql',
        '20261221000100_operational_setup.sql',
        '20261227000100_contract_service_recipients.sql',
        '20261227000200_business_account_storage.sql',
        '20261227000300_portal_recipient_qualifications.sql',
        '20261227000400_direct_person_contacts.sql',
      ])await legacy.migrator.query(await readFile(`supabase/migrations/${name}`,'utf8'));
      const ledger=await readAclLedger('scripts/cloud-sql-migration-acl-ledger.json');
      const client=await legacy.migrator.connect();
      try{
        const before=await installedReadback(client,ledger,'BASELINE_81');
        const sql=await readFile('supabase/migrations/20261231000100_portal_qualification_management.sql','utf8');
        expect(sql.match(/^commit;$/gmu)).toHaveLength(1);
        await expect(client.query(sql.replace(/^commit;$/mu,'select 1/0;\ncommit;'))).rejects.toMatchObject({code:'22012'});
        await client.query('rollback');
        expect(await installedReadback(client,ledger,'BASELINE_81')).toEqual(before);
        await client.query(sql);
        expect(await installedReadback(client,ledger,'INSTALLED_82')).toMatchObject({forceRls:62,serviceFolderAcl:true});
      }finally{client.release();}
      await assertSchemaReady(legacy.runtime);
      // On the complete schema, the original Device Session gate must still
      // reject a PUBLIC EXECUTE regression on an existing Session wrapper.
      await legacy.admin.query('grant execute on function factact.device_record_observation_session(text,jsonb) to public');
      try{
        await expect(assertSchemaReady(legacy.runtime)).rejects.toThrow(
          'Database migrations are incomplete. Device Session RPC/ACL gate is missing.');
      }finally{
        await legacy.admin.query('revoke execute on function factact.device_record_observation_session(text,jsonb) from public');
      }
      expect(await aclSummary(legacy)).toEqual({owned:68,public_execute:0,runtime_execute:37});
      await assertSchemaReady(legacy.runtime);
    }finally{await legacy.close();}
  },60_000);

  it('rolls back ACL and temporary memberships atomically on failure',async()=>{
    const legacy=await testDatabase({stopBeforeMigration:finalization,skipSeed:true,
      migrationAsNonSuperuser:true});
    try{
      const original=await readFile(`supabase/migrations/${finalization}`,'utf8');
      const injected=original.replace(/\r?\ncommit;\s*$/u,'\nselect 1/0;\ncommit;\n');
      await expect(legacy.migrator.query(injected)).rejects.toMatchObject({code:'22012'});
      await legacy.migrator.query('rollback');
      expect(await aclSummary(legacy)).toEqual({owned:49,public_execute:31,runtime_execute:38});
      expect((await legacy.admin.query(`select r.rolname role,m.member::regrole::text member,
        m.grantor::regrole::text grantor,m.admin_option,m.set_option,m.inherit_option
        from pg_auth_members m join pg_roles r on r.oid=m.roleid
        where r.rolname=any($1::text[]) order by r.rolname`,[executors])).rows)
        .toEqual(executors.sort().map(role=>({role,member:'factact_migrator',grantor:'postgres',
          admin_option:true,set_option:false,inherit_option:false})));
    }finally{await legacy.close();}
  },60_000);
  it('preserves the exact 77-migration baseline if the first recipient migration fails',async()=>{
    const file='20261227000100_contract_service_recipients.sql';
    const baseline=await testDatabase({stopBeforeMigration:file,skipSeed:true,migrationAsNonSuperuser:true});
    const ledger=await readAclLedger('scripts/cloud-sql-migration-acl-ledger.json');
    const client=await baseline.migrator.connect();
    try{
      const before=await installedReadback(client,ledger,'BASELINE_77');
      const sql=await readFile(`supabase/migrations/${file}`,'utf8');
      expect(sql.match(/^commit;$/gmu)).toHaveLength(1);
      await expect(client.query(sql.replace(/^commit;$/mu,'select 1/0;\ncommit;'))).rejects.toMatchObject({code:'22012'});
      await client.query('rollback');
      expect(await installedReadback(client,ledger,'BASELINE_77')).toEqual(before);
      expect((await client.query("select to_regclass('factact.contract_service_recipients') is null absent")).rows)
        .toEqual([{absent:true}]);
    }finally{
      client.release();
      await baseline.close();
    }
  },60_000);
});
