import type { Pool } from 'pg';

// Startup checks actual schema objects, including test/local databases without CLI history.
export async function assertSchemaReady(pool: Pool): Promise<void> {
  const required = ['factact.join_events', 'factact.work', 'factact.relations',
    'factact.support_events', 'factact.recipient_observations', 'factact.support_work_device_contexts', 'factact.support_work_target_observations',
    'factact.device_work_field_observations',
    'factact.support_decisions', 'factact.knowledge_candidates', 'factact.support_work_records',
    'factact.scoped_actor_grants','factact_private.scoped_grant_approvers',
    'factact_private.scoped_grant_management_requests', 'factact.service_request_channels', 'factact.service_request_participants', 'factact.service_requests', 'factact.service_request_updates', 'factact.service_request_notifications','factact.service_request_teams_recipients','factact.service_request_teams_intents','factact.service_request_teams_attempts','factact.contact_points','factact.support_inquiry_links','factact.public_support_receipts','factact.public_support_receipt_links','factact.request_push_subscriptions','factact.request_push_deliveries','factact.public_support_receipt_corrections','factact.initial_organization_import_requests','factact.contact_point_add_requests','factact.affiliated_person_add_requests','factact.contact_point_lifecycle_requests','factact.knowledge_candidate_reviews','factact_private.internal_operator_invitations'];
  const { rows } = await pool.query<{ name: string }>(
    'select name from unnest($1::text[]) as name where to_regclass(name) is null', [required]);
  if (rows.length) throw new Error('Database migrations are incomplete. Run npm run db:migrate for the local database before starting FACTACT.');
  const knowledgeSource=await pool.query("select 1 from pg_attribute where attrelid='factact.knowledge_candidates'::regclass and attname='source_record_id' and not attisdropped");
  if(knowledgeSource.rowCount!==1)throw new Error('Database migrations are incomplete. Knowledge source gate missing.');
  const intakeColumns=await pool.query(`select attname from pg_attribute
    where attrelid='factact.support_events'::regclass and not attisdropped and atttypid='text'::regtype
    and attname in ('intake_channel','intake_caller_phone','intake_category')`);
  if(intakeColumns.rowCount!==3)throw new Error('Database migrations are incomplete. Reception metadata columns are missing.');
  const pushIndex=await pool.query(`select 1 from pg_index i
    where i.indexrelid=to_regclass('factact.request_push_active_endpoint_unique')
    and i.indrelid=to_regclass('factact.request_push_subscriptions')
    and i.indisunique and i.indisvalid and i.indisready`);
  if(pushIndex.rowCount!==1)throw new Error('Database migrations are incomplete. Active push endpoint ownership gate is missing.');
  const portalColumn=await pool.query(`select 1 from pg_attribute
    where attrelid='factact.operators'::regclass and attname='request_portal_only'
      and atttypid='boolean'::regtype and attnotnull and not attisdropped`);
  if(portalColumn.rowCount!==1)throw new Error('Database migrations are incomplete. Request portal account boundary is missing.');
  const functions=[
    'factact.lock_service_request_context(uuid,uuid,uuid)',
    'factact_private.issue_scoped_actor_grant(text,uuid,uuid,uuid,uuid,text,uuid,uuid,text,text[],timestamp with time zone,timestamp with time zone,text)',
    'factact_private.revoke_scoped_actor_grant(text,uuid,uuid,text)',
      ];
  const missing=await pool.query('select name from unnest($1::text[]) as name where to_regprocedure(name) is null',[functions]);
  if(missing.rows.length)throw new Error('Database migrations are incomplete. Scoped Grant management functions are missing.');
  // S3c-1B must fail closed before serving HTTP if the exact Session wrappers
  // or their least-privilege function ACLs have not been migrated.
  const deviceFunctions=[
    'factact_private.setup_admin_overview(text,uuid,uuid,text)',
    'factact_private.setup_attach_recipient(text,uuid,uuid,uuid,uuid,text)',
    'factact_private.setup_create_service(text,uuid,uuid,uuid,uuid,text,text,text,text)',
    'factact_private.setup_register_party(text,uuid,uuid,text,text)',
    'factact_private.setup_request_provider(text,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,boolean,text)',
    'factact_private.setup_staff_invite(text,uuid,uuid,text,text,text)',
    'factact_private.setup_staff_stop(text,uuid,uuid,boolean,text)',

    'factact.device_record_observation_session(text,jsonb)',
    'factact.device_propose_observation_session(text,uuid,text)',
    'factact.device_confirm_observation_session(text,uuid,text)',
    'factact.device_pending_observation_reviews_session(text,integer,timestamp with time zone,uuid)',
    'factact.initial_org_import_propose_session(text,uuid,uuid,uuid,text,integer,text,text,boolean,boolean,text)',
    'factact.initial_org_import_confirm_session(text,uuid,text)',
    'factact.initial_org_import_queue_session(text,uuid,text,integer,uuid)',
    'factact.initial_org_import_confirm_batch_session(text,uuid,uuid[],text)',
    'factact.initial_org_import_return_session(text,uuid,text)',
    'factact.contact_add_propose_session(text,uuid,uuid,uuid,uuid,text[],text,text)',
    'factact.contact_add_confirm_session(text,uuid,text)',
    'factact.contact_add_directory_session(text,text,integer,uuid)',
    'factact.contact_add_queue_session(text,uuid,uuid,text,integer,uuid)',
    'factact.affiliated_person_propose_session(text,uuid,uuid,uuid,text,text,text,boolean,text,text)',
    'factact.affiliated_person_propose_for_contract_session(text,uuid,uuid,uuid,uuid,text,text,text,boolean,text,text)',
    'factact.affiliated_person_confirm_session(text,uuid,text)',
    'factact.affiliated_person_queue_session(text,uuid,uuid,text,integer,uuid)',
    'factact.contact_lifecycle_propose_session(text,uuid,uuid,uuid,uuid,text,integer,timestamptz,text,text,text)',
    'factact.contact_lifecycle_confirm_session(text,uuid,text)',
    'factact.contact_lifecycle_queue_session(text,uuid,uuid,text,integer,uuid)',
    'factact.business_account_directory_session(text,text,integer,uuid)',
    'factact.business_account_propose_session(text,uuid,uuid,uuid,uuid,jsonb)',
    'factact.business_account_confirm_session(text,uuid,text)',
    'factact.direct_person_contacts_session(text,uuid,uuid,uuid,uuid,boolean,uuid,integer)',
    'factact_private.setup_contract_recipient_overview(text,uuid,uuid,uuid)',
    'factact_private.setup_attach_person_recipient(text,uuid,uuid,uuid,uuid,text)',
    'factact_private.portal_admin_list_scoped(text,uuid,uuid,uuid,text,text,text,uuid,integer)',
    'factact_private.setup_contract_folder(text,uuid,uuid)',
    'factact_private.setup_set_contract_folder(text,uuid,uuid,text,text)',
    'factact_private.portal_admin_qualification_people(text,uuid,text,uuid,integer)',
    'factact_private.portal_admin_qualification_views(text,uuid,uuid,uuid,uuid,uuid,text,text,text,text,integer)',
    'factact_private.portal_admin_invite_partner(text,uuid,uuid,uuid,text,text,uuid,uuid,boolean,boolean)',
    'factact_private.portal_admin_set_partner(text,uuid,uuid,uuid,uuid,uuid,boolean,boolean,boolean,boolean,text)',
  ];
  const gate=await pool.query(`
    select name from unnest($1::text[]) as name
    left join pg_proc p on p.oid=to_regprocedure(name)
    where p.oid is null
      or not has_function_privilege(current_user,p.oid,'EXECUTE')
      or exists(select 1
        from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        where acl.grantee=0 and acl.privilege_type='EXECUTE')
  `,[deviceFunctions]);
  const claim=await pool.query(`select to_regprocedure('factact_private.setup_staff_claim(text,text,text)') is not null
    and has_function_privilege('factact_oidc_session_minter', 'factact_private.setup_staff_claim(text,text,text)', 'EXECUTE')
    and not has_function_privilege(current_user, 'factact_private.setup_staff_claim(text,text,text)', 'EXECUTE')
    and not has_function_privilege('public', 'factact_private.setup_staff_claim(text,text,text)', 'EXECUTE') safe`);
  if(claim.rows[0]?.safe!==true)throw new Error('Database migrations are incomplete. Internal Invitation ACL gate is missing.');
  if(gate.rows.length)throw new Error('Database migrations are incomplete. Device Session RPC/ACL gate is missing.');
}
