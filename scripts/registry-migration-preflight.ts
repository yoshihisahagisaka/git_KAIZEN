/** Read-only Registry Migration/owner Gate. No DDL or business mutations. */
import {pathToFileURL} from 'node:url';
import {Pool, type QueryResult} from 'pg';

export interface RegistryPreflightQuery {
  query(sql:string):Promise<QueryResult<RegistryPreflightRow>>;
}

interface RegistryPreflightRow {
  database_name:string;actor_name:string;server_version:number;
  may_create_role:boolean;actor_schema_create:boolean;
  actor_function_owner_count:number;actor_table_owner_count:number;
  executor_exists:boolean;executor_no_login_safe:boolean;
  executor_function_owner_count:number;executor_member_count:number;
  executor_admin_only:boolean;runtime_executor_member:boolean;
  executor_business_table_owner_count:number;executor_schema_create:boolean;
  force_rls_count:number;tenant_table_count:number;request_table_count:number;notification_table_count:number;teams_table_count:number;teams_attempt_table_count:number;contact_point_table_count:number;inquiry_link_table_count:number;public_receipt_table_count:number;public_receipt_link_table_count:number;
 push_subscription_table_count:number;push_delivery_table_count:number;public_receipt_correction_table_count:number;initial_org_import_table_count:number;contact_add_table_count:number;affiliated_person_add_table_count:number;contact_lifecycle_table_count:number;knowledge_review_table_count:number;executor_rls_policy_count:number;
  executor_name_update:boolean;executor_org_update:boolean;executor_grant_write:boolean;
  runtime_name_update:boolean;runtime_source_insert:boolean;
  runtime_private_helper:boolean;runtime_rpc_count:number;
  return_rpc_exists:boolean;return_rpc_executor_owned:boolean;
}

export type RegistryPreflightPhase='BEFORE_MIGRATION'|'INSTALLED'|'RETURN_INSTALLED'|'INCONSISTENT';
export interface RegistryPreflightResult {
  phase:RegistryPreflightPhase;go:boolean;
  database:string;actor:string;serverVersion:number;
  checks:Record<string,boolean>;
}

const SQL=`
with migration_actor as (
 select rolname,rolsuper,rolcreaterole from pg_roles where rolname=current_user
), executor as (
 select oid,not rolcanlogin and not rolsuper and not rolbypassrls
   and not rolcreaterole and not rolcreatedb and not rolinherit as safe
 from pg_roles where rolname='factact_registry_executor'
), target_functions as (
 select p.proowner from unnest(array[
  'factact_private.registry_edit_authorized(uuid,uuid,uuid,uuid,uuid,text)',
  'factact.registry_propose_display_name(uuid,uuid,uuid,uuid,uuid,uuid,text,text,bigint)',
  'factact.registry_verify_display_name(uuid,uuid,uuid,text)',
  'factact.registry_commit_display_name(uuid,uuid,uuid)',
  'factact.registry_return_display_name(uuid,uuid,uuid,text)',
  'factact_private.registry_display_name_policy_eligibility(uuid,uuid,uuid,uuid,uuid)',
  'factact_private.registry_policy_activation_decision(uuid,uuid,uuid,uuid,uuid)'
 ]) f(signature) join pg_proc p on p.oid=to_regprocedure(f.signature)
), target_tables as (
 select unnest(array['tenants','operators','organizations','people','services',
  'contract_profiles','service_recipients','scoped_actor_grants',
  'registry_edit_requests','changes','evidence','change_evidence','audit_events']) as name
), tables as (
 select t.name,c.relowner,c.relrowsecurity,c.relforcerowsecurity
 from target_tables t
 left join pg_class c on c.oid=to_regclass('factact.'||t.name)
)
select current_database() as database_name,current_user as actor_name,
 current_setting('server_version_num')::integer as server_version,
 (select rolsuper or rolcreaterole from migration_actor) as may_create_role,
 (has_schema_privilege(current_user,'factact','CREATE')
  and has_schema_privilege(current_user,'factact_private','CREATE')) as actor_schema_create,
 (select count(*)::integer from target_functions f
  where f.proowner=current_user::regrole) as actor_function_owner_count,
 (select count(*)::integer from tables t
  where t.relowner is not null and (t.relowner=current_user::regrole
   or (select rolsuper from migration_actor))) as actor_table_owner_count,
 exists(select 1 from executor) as executor_exists,
 coalesce((select safe from executor),false) as executor_no_login_safe,
 (select count(*)::integer from target_functions f
  where f.proowner=(select oid from executor)) as executor_function_owner_count,
 (select count(*)::integer from pg_auth_members m
  where m.roleid=(select oid from executor)
   or m.member=(select oid from executor)) as executor_member_count,
 (select count(*)=1 and bool_and(m.member=current_user::regrole
    and m.admin_option and not m.set_option and not m.inherit_option
    and g.rolsuper)
  from pg_auth_members m join pg_roles g on g.oid=m.grantor
  where m.roleid=(select oid from executor)) as executor_admin_only,
 exists(select 1 from pg_auth_members m
  where m.roleid=(select oid from executor)
    and m.member='factact_runtime'::regrole) as runtime_executor_member,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('factact','factact_private')
   and c.relowner=(select oid from executor)) as executor_business_table_owner_count,
 (case when exists(select 1 from executor) then
  has_schema_privilege('factact_registry_executor','factact','CREATE') or
  has_schema_privilege('factact_registry_executor','factact_private','CREATE')
  else false end) as executor_schema_create,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='factact' and c.relkind='r'
    and c.relrowsecurity and c.relforcerowsecurity) as force_rls_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='factact' and c.relkind='r') as tenant_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='factact' and c.relkind='r' and c.relname in
   ('service_request_channels','service_request_participants','service_requests','service_request_updates')) as request_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='service_request_notifications') as notification_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname in ('service_request_teams_recipients','service_request_teams_intents')) as teams_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='service_request_teams_attempts') as teams_attempt_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='contact_points') as contact_point_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='support_inquiry_links') as inquiry_link_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='public_support_receipts') as public_receipt_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='public_support_receipt_links') as public_receipt_link_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='request_push_subscriptions') as push_subscription_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='request_push_deliveries') as push_delivery_table_count,
 (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='public_support_receipt_corrections') as public_receipt_correction_table_count,
  (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='initial_organization_import_requests') as initial_org_import_table_count,
  (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='contact_point_add_requests') as contact_add_table_count,
  (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='affiliated_person_add_requests') as affiliated_person_add_table_count,
  (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='contact_point_lifecycle_requests') as contact_lifecycle_table_count,
  (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='factact' and c.relkind='r' and c.relname='knowledge_candidate_reviews') as knowledge_review_table_count,
  (select count(*)::integer from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='factact' and c.relkind='r' and c.relname in
    ('contract_service_recipients','applications','business_accounts','business_account_assignments','business_account_change_requests')) as recipient_release_table_count,
 (select count(*)::integer from pg_policies p join target_tables t
  on t.name=p.tablename where p.schemaname='factact'
   and p.policyname='registry_executor_tenant') as executor_rls_policy_count,
 (case when exists(select 1 from executor) then
  has_column_privilege('factact_registry_executor','factact.people','display_name','UPDATE')
  else false end) as executor_name_update,
 (case when exists(select 1 from executor) then
  has_column_privilege('factact_registry_executor','factact.people','organization_id','UPDATE')
  else false end) as executor_org_update,
 (case when exists(select 1 from executor) then
  has_table_privilege('factact_registry_executor','factact.scoped_actor_grants','UPDATE')
    or has_table_privilege('factact_registry_executor','factact.scoped_actor_grants','INSERT')
  else false end) as executor_grant_write,
 has_column_privilege('factact_runtime','factact.people','display_name','UPDATE')
  as runtime_name_update,
 has_table_privilege('factact_runtime','factact.registry_edit_requests','INSERT')
  as runtime_source_insert,
 (has_function_privilege('factact_runtime',
   'factact_private.registry_edit_authorized(uuid,uuid,uuid,uuid,uuid,text)','EXECUTE')
  or has_function_privilege('factact_runtime',
   'factact_private.registry_person_context_lock(uuid,uuid,uuid,uuid,uuid)','EXECUTE'))
  as runtime_private_helper,
 (to_regprocedure('factact.registry_return_display_name(uuid,uuid,uuid,text)') is not null)
  as return_rpc_exists,
 coalesce((select p.proowner=(select oid from executor) from pg_proc p
  where p.oid=to_regprocedure('factact.registry_return_display_name(uuid,uuid,uuid,text)')),
   false) as return_rpc_executor_owned,
 (select count(*)::integer from unnest(array[
  'factact.registry_propose_display_name(uuid,uuid,uuid,uuid,uuid,uuid,text,text,bigint)',
  'factact.registry_verify_display_name(uuid,uuid,uuid,text)',
  'factact.registry_commit_display_name(uuid,uuid,uuid)',
  'factact.registry_return_display_name(uuid,uuid,uuid,text)']) as f(signature)
  where to_regprocedure(f.signature) is not null
    and has_function_privilege('factact_runtime',to_regprocedure(f.signature),'EXECUTE'))
  as runtime_rpc_count
`;

/** One SELECT only. Can run with a read-only transaction/DB credential. */
export async function readRegistryPreflight(db:RegistryPreflightQuery):Promise<RegistryPreflightResult>{
  const {rows}=await db.query(SQL);const r=rows[0];
  if(!r)throw Error('REGISTRY_PREFLIGHT_UNAVAILABLE');
  const expectedRpcCount=r.return_rpc_exists?4:3;
  const expectedFunctionCount=r.return_rpc_exists?7:4;
  // Recognize the two explicitly reviewed ledgers, never accept a partial
  // request migration or an unprotected extra table just because the count matches.
  const releaseTables=(r as typeof r&{recipient_release_table_count:number}).recipient_release_table_count;
  const forcedTenantRls=r.force_rls_count===r.tenant_table_count&&
    ((r.tenant_table_count===37&&r.request_table_count===0&&r.notification_table_count===0&&r.teams_table_count===0&&r.teams_attempt_table_count===0)||
     (r.tenant_table_count===41&&r.request_table_count===4&&r.notification_table_count===0&&r.teams_table_count===0&&r.teams_attempt_table_count===0)||
     (r.tenant_table_count===42&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===0)||
     (r.tenant_table_count===44&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===0)||
     (r.tenant_table_count===45&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===0)||
     (r.tenant_table_count===46&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===0)||
     (r.tenant_table_count===47&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===0)||
     (r.tenant_table_count===48&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===0)||
     (r.tenant_table_count===49&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===0)||
     (r.tenant_table_count===50&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===0)||
     (r.tenant_table_count===51&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===1&&r.public_receipt_correction_table_count===0)||
     (r.tenant_table_count===52&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===1&&r.public_receipt_correction_table_count===1&&r.initial_org_import_table_count===0)||
     (r.tenant_table_count===53&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===1&&r.public_receipt_correction_table_count===1&&r.initial_org_import_table_count===1&&r.contact_add_table_count===0)||
     (r.tenant_table_count===54&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===1&&r.public_receipt_correction_table_count===1&&r.initial_org_import_table_count===1&&r.contact_add_table_count===1&&r.affiliated_person_add_table_count===0)||
     (r.tenant_table_count===55&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===1&&r.public_receipt_correction_table_count===1&&r.initial_org_import_table_count===1&&r.contact_add_table_count===1&&r.affiliated_person_add_table_count===1&&r.contact_lifecycle_table_count===0)||
     (r.tenant_table_count===56&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===1&&r.public_receipt_correction_table_count===1&&r.initial_org_import_table_count===1&&r.contact_add_table_count===1&&r.affiliated_person_add_table_count===1&&r.contact_lifecycle_table_count===1&&r.knowledge_review_table_count===0)||
     ((r.tenant_table_count===57||(r.tenant_table_count===62&&releaseTables===5))&&r.request_table_count===4&&r.notification_table_count===1&&r.teams_table_count===2&&r.teams_attempt_table_count===1&&r.contact_point_table_count===1&&r.inquiry_link_table_count===1&&r.public_receipt_table_count===1&&r.public_receipt_link_table_count===1&&r.push_subscription_table_count===1&&r.push_delivery_table_count===1&&r.public_receipt_correction_table_count===1&&r.initial_org_import_table_count===1&&r.contact_add_table_count===1&&r.affiliated_person_add_table_count===1&&r.contact_lifecycle_table_count===1&&r.knowledge_review_table_count===1));
  const common=r.server_version>=160000 && forcedTenantRls
    && !r.runtime_name_update && !r.runtime_source_insert
    && !r.runtime_private_helper && r.runtime_rpc_count===expectedRpcCount;
  const before=!r.executor_exists && !r.return_rpc_exists && r.may_create_role
    && r.actor_schema_create && r.actor_function_owner_count===4
    && r.actor_table_owner_count===13;
  const installed=r.executor_exists && r.executor_no_login_safe
    && r.executor_function_owner_count===expectedFunctionCount
    && (!r.return_rpc_exists || r.return_rpc_executor_owned)
    && r.executor_member_count===1 && r.executor_admin_only
    && !r.runtime_executor_member
    && r.executor_business_table_owner_count===0 && !r.executor_schema_create
    && r.executor_rls_policy_count===13 && r.executor_name_update
    && !r.executor_org_update && !r.executor_grant_write;
  const phase:RegistryPreflightPhase=before?'BEFORE_MIGRATION':
    installed?(r.return_rpc_exists?'RETURN_INSTALLED':'INSTALLED'):'INCONSISTENT';
  return {phase,go:common&&(before||installed),database:r.database_name,
    actor:r.actor_name,serverVersion:r.server_version,
    checks:{postgres16Plus:r.server_version>=160000,forcedTenantRls,
      runtimeNoNameUpdate:!r.runtime_name_update,runtimeNoSourceInsert:!r.runtime_source_insert,
      runtimeNoPrivateHelper:!r.runtime_private_helper,
      runtimeExpectedRpcs:r.runtime_rpc_count===expectedRpcCount,
      returnRpcInstalled:r.return_rpc_exists && r.return_rpc_executor_owned,
      migratorRoleCreation:r.may_create_role,
      migratorOwnsBaseFunctions:r.actor_function_owner_count===4,
      migratorOwnsTables:r.actor_table_owner_count===13,
      migratorSchemaCreate:r.actor_schema_create,
      executorNoLoginBypass:r.executor_no_login_safe,
      executorOwnsTargetFunctions:r.executor_function_owner_count===expectedFunctionCount,
      executorExactAdminOnly:r.executor_member_count===1&&r.executor_admin_only,
      runtimeNoExecutorMembership:!r.runtime_executor_member,
      executorNoBusinessTables:r.executor_business_table_owner_count===0,
      executorNoSchemaCreate:!r.executor_schema_create,
      executorThirteenRlsPolicies:r.executor_rls_policy_count===13,
      executorOnlyNameNotOrganization:r.executor_name_update&&!r.executor_org_update,
      executorNoGrantMutation:!r.executor_grant_write},
  };
}

async function main():Promise<void>{
  const url=process.env.FACTACT_MIGRATION_DATABASE_URL;
  if(!url){process.stderr.write('FACTACT_MIGRATION_DATABASE_URL is required.\n');process.exitCode=2;return;}
  const ssl=process.env.FACTACT_MIGRATION_DB_SSL==='true';
  const pool=new Pool({connectionString:url,ssl:ssl?{rejectUnauthorized:true}:false,
    connectionTimeoutMillis:5000,statement_timeout:5000,max:1,
    application_name:'factact-registry-migrator-preflight'});
  try{
    const result=await readRegistryPreflight(pool);
    // Neither credentials nor connection URL are emitted.
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
    if(!result.go)process.exitCode=1;
  }catch(error){
    const code=(error as {code?:string}).code;
    process.stderr.write('Registry preflight unavailable: '+(code??'UNKNOWN')+'\n');
    process.exitCode=2;
  }finally{await pool.end();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  await main();
}
