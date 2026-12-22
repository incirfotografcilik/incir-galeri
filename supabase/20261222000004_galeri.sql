-- İNCİR GALERİ: WhatsApp bağlantısıyla açılan fotoğraf seçim paneli
-- Yalnızca yeni tablolar ekler; Ajanda'nın mevcut tablolarına ve verilerine dokunmaz.
-- Fotoğraflar Google Drive'da kalır; burada yalnızca dosya kimliği, adı ve çiftin seçimi durur.

create table if not exists public.galleries (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,                 -- WhatsApp bağlantısındaki gizli anahtar (yenilenebilir)
  title text not null,                        -- "Elif & Erhan"
  shoot_kind text not null default '',        -- Düğün, Kına, Nişan, Dış çekim...
  event_date date,                            -- karşılama ekranındaki tarih / geri sayım
  booking_id uuid references public.bookings(id) on delete set null,
  drive_folder_id text not null,
  welcome_text text not null default '',
  cover_file_id text,
  max_select int check (max_select is null or max_select > 0),
  allow_download boolean not null default true,
  status text not null default 'acik' check (status in ('acik','kilitli','kapali')),
  expires_on date,
  synced_at timestamptz,
  file_count int not null default 0,
  video_count int not null default 0,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version int not null default 1,
  deleted_at timestamptz
);

create table if not exists public.gallery_files (
  gallery_id uuid not null references public.galleries(id) on delete cascade,
  file_id text not null,
  name text not null,
  mime text not null default '',
  kind text not null default 'foto' check (kind in ('foto','video')),
  section text not null default '',
  sort int not null default 0,
  width int,
  height int,
  size_bytes bigint,
  primary key (gallery_id, file_id)
);
create index if not exists gallery_files_sort_idx on public.gallery_files(gallery_id, sort);

-- Çiftin güncel seçimi (gelin ve damat aynı listeyi görür; her dosya ayrı satır, birbirinin üzerine yazmaz)
create table if not exists public.gallery_picks (
  gallery_id uuid not null references public.galleries(id) on delete cascade,
  file_id text not null,
  note text not null default '',
  picked_at timestamptz not null default now(),
  primary key (gallery_id, file_id),
  foreign key (gallery_id, file_id) references public.gallery_files(gallery_id, file_id) on delete cascade
);

-- "Seçimi gönder" anındaki kopya (tur tur saklanır)
create table if not exists public.gallery_selections (
  id uuid primary key default gen_random_uuid(),
  gallery_id uuid not null references public.galleries(id) on delete cascade,
  round int not null,
  sender_name text not null default '',
  note text not null default '',
  items jsonb not null default '[]'::jsonb,   -- [{"file_id":..,"name":..,"note":..}]
  item_count int not null default 0,
  submitted_at timestamptz not null default now(),
  seen_at timestamptz,
  unique (gallery_id, round)
);

-- Ayarlar: Drive API anahtarı (yalnızca ofis kullanıcıları okur) ve seçimin bildirileceği WhatsApp numarası
create table if not exists public.gallery_settings (
  id int primary key default 1 check (id = 1),
  drive_api_key text not null default '',
  notify_whatsapp text not null default '',
  base_url text not null default 'https://galeri.incirfotografcilik.com.tr/',
  updated_at timestamptz not null default now(),
  version int not null default 1
);
insert into public.gallery_settings (id) values (1) on conflict do nothing;

-- Yetkiler: tablolara yalnızca ofis kullanıcıları (yönetici, yetkili) erişir. Giriş yapmamış kişi hiçbir tabloyu okuyamaz.
alter table public.galleries enable row level security;
alter table public.gallery_files enable row level security;
alter table public.gallery_picks enable row level security;
alter table public.gallery_selections enable row level security;
alter table public.gallery_settings enable row level security;

revoke all on public.galleries, public.gallery_files, public.gallery_picks, public.gallery_selections, public.gallery_settings from anon;
grant select, insert, update, delete on public.galleries, public.gallery_files, public.gallery_picks, public.gallery_selections to authenticated;
grant select, update on public.gallery_settings to authenticated;

drop policy if exists galleries_office on public.galleries;
create policy galleries_office on public.galleries for all to authenticated using (public.is_office()) with check (public.is_office());
drop policy if exists gallery_files_office on public.gallery_files;
create policy gallery_files_office on public.gallery_files for all to authenticated using (public.is_office()) with check (public.is_office());
drop policy if exists gallery_picks_office on public.gallery_picks;
create policy gallery_picks_office on public.gallery_picks for all to authenticated using (public.is_office()) with check (public.is_office());
drop policy if exists gallery_selections_office on public.gallery_selections;
create policy gallery_selections_office on public.gallery_selections for all to authenticated using (public.is_office()) with check (public.is_office());
drop policy if exists gallery_settings_read on public.gallery_settings;
create policy gallery_settings_read on public.gallery_settings for select to authenticated using (public.is_office());
drop policy if exists gallery_settings_write on public.gallery_settings;
create policy gallery_settings_write on public.gallery_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- İki aşamalı doğrulama kuralı Ajanda'daki gibi burada da geçerli
do $$
declare t text;
begin
  foreach t in array array['galleries','gallery_files','gallery_picks','gallery_selections','gallery_settings'] loop
    execute format('drop policy if exists %I_mfa on public.%I', t, t);
    execute format('create policy %I_mfa on public.%I as restrictive for all to authenticated using (public.mfa_ok()) with check (public.mfa_ok())', t, t);
  end loop;
end $$;

drop trigger if exists galleries_touch on public.galleries;
create trigger galleries_touch before update on public.galleries for each row execute function public.touch_row();
drop trigger if exists galleries_audit on public.galleries;
create trigger galleries_audit after insert or update or delete on public.galleries for each row execute function public.audit_row();

-- Yeni bağlantı anahtarı: 22 karakter, URL'de güvenli, tahmin edilemez (122 bit)
create or replace function public.gallery_new_token() returns text
language sql volatile set search_path = public as $$
  select translate(rtrim(encode(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '='), '+/', '-_')
$$;
alter table public.galleries alter column token set default public.gallery_new_token();

-- Bağlantıyı yenile: eski WhatsApp bağlantısı hemen çalışmaz olur
create or replace function public.gallery_renew_token(p_id uuid) returns text
language plpgsql security invoker set search_path = public as $$
declare t text := public.gallery_new_token();
begin
  update public.galleries set token = t where id = p_id and deleted_at is null;
  if not found then raise exception 'Galeri bulunamadı'; end if;
  return t;
end $$;
revoke execute on function public.gallery_renew_token(uuid) from anon, public;
grant execute on function public.gallery_renew_token(uuid) to authenticated;

-- ÇİFT TARAFI: giriş yok, yalnızca bağlantıdaki anahtarla çalışan üç işlem.
-- Ortak kontrol: anahtar geçerli, galeri silinmemiş, kapatılmamış, süresi dolmamış.
create or replace function public.gallery_by_token(p_token text) returns public.galleries
language sql stable security definer set search_path = public as $$
  select g.* from public.galleries g
  where g.token = p_token and length(p_token) between 16 and 64
    and g.deleted_at is null and g.status <> 'kapali'
    and (g.expires_on is null or g.expires_on >= (now() at time zone 'Europe/Istanbul')::date)
$$;
revoke execute on function public.gallery_by_token(text) from anon, authenticated, public;

create or replace function public.gallery_open(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.galleries; last_sel public.gallery_selections;
begin
  g := public.gallery_by_token(p_token);
  if g.id is null then raise exception 'galeri_yok' using errcode = 'P0002'; end if;
  select * into last_sel from public.gallery_selections where gallery_id = g.id order by round desc limit 1;
  return jsonb_build_object(
    'title', g.title, 'shoot_kind', g.shoot_kind, 'event_date', g.event_date,
    'welcome_text', g.welcome_text, 'cover_file_id', g.cover_file_id,
    'max_select', g.max_select, 'allow_download', g.allow_download, 'status', g.status,
    'drive_folder_id', case when g.allow_download then g.drive_folder_id end,
    'studio', (select jsonb_build_object('name', c.name, 'logo_url', c.logo_url, 'phone', c.phone, 'website', c.website)
               from public.company_settings c where c.id = 1),
    'notify_whatsapp', (select s.notify_whatsapp from public.gallery_settings s where s.id = 1),
    'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.file_id, 'name', f.name, 'kind', f.kind,
                         'section', f.section, 'w', f.width, 'h', f.height) order by f.sort, f.name)
                       from public.gallery_files f where f.gallery_id = g.id), '[]'::jsonb),
    'picks', coalesce((select jsonb_agg(jsonb_build_object('id', p.file_id, 'note', p.note) order by p.picked_at)
                       from public.gallery_picks p where p.gallery_id = g.id), '[]'::jsonb),
    'last_round', last_sel.round, 'last_submitted_at', last_sel.submitted_at
  );
end $$;

create or replace function public.gallery_pick(p_token text, p_file_id text, p_on boolean, p_note text default '')
returns int
language plpgsql volatile security definer set search_path = public as $$
declare g public.galleries;
begin
  g := public.gallery_by_token(p_token);
  if g.id is null then raise exception 'galeri_yok' using errcode = 'P0002'; end if;
  if g.status <> 'acik' then raise exception 'secim_kapali' using errcode = 'P0001'; end if;
  if p_on then
    if not exists (select 1 from public.gallery_files where gallery_id = g.id and file_id = p_file_id) then
      raise exception 'dosya_yok' using errcode = 'P0002';
    end if;
    insert into public.gallery_picks (gallery_id, file_id, note)
    values (g.id, p_file_id, left(coalesce(p_note, ''), 500))
    on conflict (gallery_id, file_id) do update set note = excluded.note;
  else
    delete from public.gallery_picks where gallery_id = g.id and file_id = p_file_id;
  end if;
  return (select count(*) from public.gallery_picks where gallery_id = g.id);
end $$;

create or replace function public.gallery_submit(p_token text, p_name text default '', p_note text default '')
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare g public.galleries; n int; r int; its jsonb;
begin
  g := public.gallery_by_token(p_token);
  if g.id is null then raise exception 'galeri_yok' using errcode = 'P0002'; end if;
  if g.status <> 'acik' then raise exception 'secim_kapali' using errcode = 'P0001'; end if;
  -- aynı anda iki gönderim aynı tur numarasını almasın
  perform 1 from public.galleries where id = g.id for update;
  select coalesce(jsonb_agg(jsonb_build_object('file_id', p.file_id, 'name', f.name, 'section', f.section, 'note', p.note)
                  order by f.sort, f.name), '[]'::jsonb), count(*)
    into its, n
    from public.gallery_picks p join public.gallery_files f on f.gallery_id = p.gallery_id and f.file_id = p.file_id
   where p.gallery_id = g.id;
  if n = 0 then raise exception 'secim_bos' using errcode = 'P0001'; end if;
  select coalesce(max(round), 0) + 1 into r from public.gallery_selections where gallery_id = g.id;
  insert into public.gallery_selections (gallery_id, round, sender_name, note, items, item_count)
  values (g.id, r, left(coalesce(p_name, ''), 80), left(coalesce(p_note, ''), 1000), its, n);
  return jsonb_build_object('round', r, 'count', n);
end $$;

revoke execute on function public.gallery_open(text), public.gallery_pick(text, text, boolean, text), public.gallery_submit(text, text, text) from public;
grant execute on function public.gallery_open(text), public.gallery_pick(text, text, boolean, text), public.gallery_submit(text, text, text) to anon, authenticated;

-- Gelin ve damat farklı telefonlardan bakarken seçimi tazelemek için hafif sorgu
create or replace function public.gallery_picks(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare g public.galleries;
begin
  g := public.gallery_by_token(p_token);
  if g.id is null then raise exception 'galeri_yok' using errcode = 'P0002'; end if;
  return jsonb_build_object('status', g.status,
    'picks', coalesce((select jsonb_agg(jsonb_build_object('id', p.file_id, 'note', p.note) order by p.picked_at)
                       from public.gallery_picks p where p.gallery_id = g.id), '[]'::jsonb),
    'last_round', (select max(round) from public.gallery_selections s where s.gallery_id = g.id));
end $$;
revoke execute on function public.gallery_picks(text) from public;
grant execute on function public.gallery_picks(text) to anon, authenticated;
