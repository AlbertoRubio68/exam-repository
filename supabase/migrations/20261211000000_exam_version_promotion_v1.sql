-- PREPARED, NOT APPLIED. Backend-only CAS promotion; Storage verification is external.
-- No historical migration, content object, client privilege or attempt FK is changed.
begin;
create table public.exam_version_promotions_v1 (
  request_id uuid primary key,
  payload jsonb not null,
  result jsonb,
  created_at timestamptz not null default now()
);
alter table public.exam_version_promotions_v1 enable row level security;
revoke all on public.exam_version_promotions_v1 from public, anon, authenticated;
grant select, insert, update on public.exam_version_promotions_v1 to service_role;

create function public.promote_exam_versions_v1(p_payload jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = pg_catalog
as $$
declare
  request uuid;
  e jsonb;
  old_row public.exam_versions%rowtype;
  receipt public.exam_version_promotions_v1%rowtype;
  response jsonb := '[]'::jsonb;
  n integer;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'READ COMMITTED required';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object'
    or (select array_agg(k order by k) from jsonb_object_keys(p_payload) k)
      is distinct from array['entries','request_id']::text[]
    or jsonb_typeof(p_payload->'entries') is distinct from 'array'
    or coalesce(p_payload->>'request_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then raise exception 'Invalid payload'; end if;
  request := (p_payload->>'request_id')::uuid;
  n := jsonb_array_length(p_payload->'entries');
  if n < 1 or n > 100 then raise exception 'Invalid batch size'; end if;
  if (select count(distinct value->>'exam_id') from jsonb_array_elements(p_payload->'entries')) <> n
    or (select count(distinct value->>'id') from jsonb_array_elements(p_payload->'entries')) <> n
  then raise exception 'Duplicate or missing identities'; end if;

  for e in select value from jsonb_array_elements(p_payload->'entries') loop
    if jsonb_typeof(e) is distinct from 'object'
      or (select array_agg(k order by k) from jsonb_object_keys(e) k) is distinct from
        array['checksum','content_path','exam_id','expected_current_id','id','pdf_path','version']::text[]
      or exists(select 1 from unnest(array['checksum','content_path','exam_id','expected_current_id','id','version']) field
        where jsonb_typeof(e->field) is distinct from 'string')
      or coalesce(e->>'exam_id','') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
      or coalesce(e->>'version','') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
      or coalesce(e->>'checksum','') !~ '^[0-9a-f]{64}$'
      or coalesce(e->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(e->>'expected_current_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or e->>'id' = e->>'expected_current_id'
      or e->>'content_path' is distinct from
        ('exams/' || (e->>'exam_id') || '/' || (e->>'version') || '-' || (e->>'checksum') || '.json')
      or (e->'pdf_path' <> 'null'::jsonb and (
        jsonb_typeof(e->'pdf_path') <> 'string'
        or e->>'pdf_path' !~ '^pdf/[A-Za-z0-9._/-]+[.]pdf$'
        or e->>'pdf_path' ~ '(^|/)([.][.]?|)(/|$)'))
    then raise exception 'Invalid entry'; end if;
  end loop;

  -- A unique request row serializes identical request IDs before examination locks.
  -- In a second command under READ COMMITTED, a waiter sees the committed receipt.
  insert into public.exam_version_promotions_v1(request_id,payload)
    values(request,p_payload) on conflict(request_id) do nothing;
  select * into strict receipt from public.exam_version_promotions_v1
    where request_id=request for update;
  if receipt.payload <> p_payload then raise exception 'Divergent request identity'; end if;

  -- Lock a stable parent even when current is missing. All cooperative writers
  -- acquire every parent in C order before reading current in a NEW statement.
  for e in select value from jsonb_array_elements(p_payload->'entries')
      order by (value->>'exam_id') collate "C" loop
    perform 1 from public.exam_catalog where id=e->>'exam_id' for update;
    if not found then raise exception 'Unknown exam'; end if;
  end loop;

  for e in select value from jsonb_array_elements(p_payload->'entries')
      order by (value->>'exam_id') collate "C" loop
    select count(*) into n from public.exam_versions where exam_id=e->>'exam_id' and is_current;
    if n <> 1 then raise exception 'Current missing or multiple'; end if;
    select * into strict old_row from public.exam_versions where exam_id=e->>'exam_id' and is_current for update;
    if receipt.result is not null then
      -- Exact retry is observation only, never reactivation of a superseded target.
      if old_row.id <> (e->>'id')::uuid or old_row.version <> e->>'version'
        or old_row.content_path <> e->>'content_path'
        or old_row.checksum is distinct from e->>'checksum'
        or old_row.pdf_path is distinct from e->>'pdf_path'
      then raise exception 'Receipt superseded or drifted'; end if;
      continue;
    end if;
    if old_row.id <> (e->>'expected_current_id')::uuid
      or old_row.pdf_path is distinct from e->>'pdf_path'
    then raise exception 'Stale current or PDF mismatch'; end if;
    -- Existing DB targets are never overwritten or reactivated, even if identical.
    if exists(select 1 from public.exam_versions where id=(e->>'id')::uuid
      or (exam_id=e->>'exam_id' and version=e->>'version')
      or content_path=e->>'content_path')
    then raise exception 'Immutable target collision'; end if;
    update public.exam_versions set is_current=false where id=old_row.id;
    -- Separate statements satisfy the immediate partial unique index. MVCC hides
    -- the internal gap; any later exception rolls back pointer and receipt together.
    insert into public.exam_versions(id,exam_id,version,content_path,pdf_path,checksum,is_current)
      values((e->>'id')::uuid,e->>'exam_id',e->>'version',e->>'content_path',e->>'pdf_path',e->>'checksum',true);
    response := response || jsonb_build_array(jsonb_build_object('exam_id',e->>'exam_id','id',e->>'id'));
  end loop;
  if receipt.result is not null then return receipt.result; end if;
  update public.exam_version_promotions_v1 set result=response where request_id=request;
  return response;
end;
$$;
revoke all on function public.promote_exam_versions_v1(jsonb) from public, anon, authenticated;
grant execute on function public.promote_exam_versions_v1(jsonb) to service_role;
commit;
