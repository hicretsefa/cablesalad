-- short links for shared labs. paste this into the supabase sql editor and run it, twice is fine too.
-- nobody can touch the table directly, there are only two functions: put a lab in, get a lab out

create table if not exists public.cablesalad_labs (
  id text primary key,
  lab jsonb not null,
  print bytea not null unique, -- hash of the lab, so sharing the same one twice gives the same link
  made timestamptz not null default now(),
  opened int not null default 0
);

alter table public.cablesalad_labs enable row level security; -- and no policies on purpose
revoke all on table public.cablesalad_labs from anon, authenticated;
create index if not exists cablesalad_labs_made on public.cablesalad_labs (made);

create or replace function public.cablesalad_save(lab jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  letters constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  hash constant bytea := sha256(convert_to(lab::text, 'UTF8'));
  found_id text;
begin
  if lab is null or jsonb_typeof(lab) <> 'object' or lab ->> 'v' is distinct from '1'
     or jsonb_typeof(lab -> 'devices') is distinct from 'array' or length(lab::text) > 40000 then
    raise exception 'that is not a lab' using errcode = '22023';
  end if;

  select l.id into found_id from public.cablesalad_labs l where l.print = hash;
  if found_id is not null then return found_id; end if;

  -- its a free database, so there is a limit. the app falls back to long links when this says no
  if (select count(*) from public.cablesalad_labs where made > now() - interval '1 minute') >= 20
     or (select count(*) from public.cablesalad_labs) >= 6000 then
    raise exception 'too busy, use a long link' using errcode = '53400';
  end if;

  for try in 1..5 loop
    select string_agg(substr(letters, 1 + get_byte(r.b, i) % 31, 1), '') into found_id
    from (select uuid_send(gen_random_uuid()) as b) r, unnest(array[0, 1, 2, 3, 4, 5, 9]) i;
    begin
      insert into public.cablesalad_labs (id, lab, print) values (found_id, lab, hash);
      return found_id;
    exception when unique_violation then
      -- somebody shared the same lab a millisecond ago, or the dice rolled an old id
      select l.id into found_id from public.cablesalad_labs l where l.print = hash;
      if found_id is not null then return found_id; end if;
    end;
  end loop;
  raise exception 'no luck, try again' using errcode = '53400';
end $$;

create or replace function public.cablesalad_open(id text) returns jsonb
language sql security definer set search_path = '' as $$
  update public.cablesalad_labs l set opened = l.opened + 1 where l.id = cablesalad_open.id returning l.lab;
$$;

revoke all on function public.cablesalad_save(jsonb) from public;
revoke all on function public.cablesalad_open(text) from public;
grant execute on function public.cablesalad_save(jsonb) to anon, authenticated;
grant execute on function public.cablesalad_open(text) to anon, authenticated;
