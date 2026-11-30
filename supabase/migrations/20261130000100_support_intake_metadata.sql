-- Original operator-recorded reception metadata, not Registry or verified caller identity.
begin;
alter table factact.support_events
 add column intake_channel text,
 add column intake_caller_phone text,
 add column intake_category text,
 add constraint support_intake_channel_check check(intake_channel is null or intake_channel in ('PHONE','WEB','OTHER','UNKNOWN')),
 add constraint support_intake_category_check check(intake_category is null or intake_category in ('PC','NETWORK','PRINTER','PHONE','OTHER')),
 add constraint support_intake_phone_check check(intake_caller_phone is null or
  (intake_channel is not distinct from 'PHONE' and intake_caller_phone ~ '^0[1-9][0-9]{8,9}$')),
 add constraint support_intake_metadata_shape_check check(intake_channel is not null or
  (intake_caller_phone is null and intake_category is null));
-- Preserve historical event source fields even for roles with general maintenance access.
create function factact_private.reject_support_intake_metadata_update() returns trigger
 language plpgsql set search_path=pg_catalog as $$ begin
 if new.intake_channel is distinct from old.intake_channel
  or new.intake_caller_phone is distinct from old.intake_caller_phone
  or new.intake_category is distinct from old.intake_category
 then raise exception 'original reception metadata immutable' using errcode='55000';end if;
 return new;
 end $$;
revoke all on function factact_private.reject_support_intake_metadata_update() from public,factact_runtime;
create trigger support_intake_metadata_immutable before update on factact.support_events
 for each row execute function factact_private.reject_support_intake_metadata_update();
commit;
