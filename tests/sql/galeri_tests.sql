insert into auth.users(id, email, raw_app_meta_data) values
 ('aaaaaaaa-0000-4000-8000-000000000005','mfa@test.local','{"role":"admin"}');
update public.profiles set role = (select raw_app_meta_data->>'role' from auth.users u where u.id = profiles.id);
insert into auth.mfa_factors(user_id, factor_type, status) values ('aaaaaaaa-0000-4000-8000-000000000005','totp','verified');

-- Yetkili kullanıcı galeri açar ve Drive listesini kaydeder
do $$ declare gid uuid; tok text; begin
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"aal":"aal1"}',true);
  execute 'set local role authenticated';
  insert into galleries(title, shoot_kind, event_date, drive_folder_id, max_select)
    values ('Test Çift 1', 'Düğün', current_date + 12, 'FOLDER1', 3) returning id, token into gid, tok;
  perform t.ok('Yönetim','Yetkili kullanıcı galeri açabilir', gid is not null, '');
  perform t.ok('Yönetim','Bağlantı anahtarı 22 karakter ve URL güvenli', length(tok)=22 and tok ~ '^[A-Za-z0-9_-]+$', tok);
  insert into gallery_files(gallery_id, file_id, name, kind, section, sort)
    select gid, 'F'||i, 'IA7A'||(1000+i)||'.jpg', case when i=10 then 'video' else 'foto' end, case when i<=5 then 'Hazırlık' else 'Düğün' end, i
    from generate_series(1,10) i;
  perform t.ok('Yönetim','Dosya listesi kaydedilir', (select count(*) from gallery_files where gallery_id=gid)=10, '');
  insert into galleries(title, drive_folder_id, status) values ('Kapalı galeri', 'F2', 'kapali');
  insert into galleries(title, drive_folder_id, expires_on) values ('Süresi dolmuş', 'F3', current_date - 1);
  perform set_config('t.gid', gid::text, false);
  perform set_config('t.tok', tok, false);
end $$;

-- Giriş yapmamış kişi tabloları göremez
do $$ declare c int; ok boolean; begin
  execute 'set local role anon';
  begin select count(*) into c from galleries; ok := false; exception when insufficient_privilege then ok := true; end;
  perform t.ok('Güvenlik','Giriş yapmamış kişi galeri tablosunu okuyamaz', ok, '');
  begin select count(*) into c from gallery_settings; ok := false; exception when insufficient_privilege then ok := true; end;
  perform t.ok('Güvenlik','Giriş yapmamış kişi ayarları (Drive anahtarı) okuyamaz', ok, '');
  begin select count(*) into c from gallery_selections; ok := false; exception when insufficient_privilege then ok := true; end;
  perform t.ok('Güvenlik','Giriş yapmamış kişi seçimleri okuyamaz', ok, '');
  begin perform public.gallery_by_token(current_setting('t.tok')); ok := false; exception when insufficient_privilege then ok := true; end;
  perform t.ok('Güvenlik','İç yardımcı işlev dışarıya kapalı', ok, '');
end $$;

-- Çift: bağlantıyla açar, seçer, not yazar, gönderir
do $$ declare j jsonb; n int; ok boolean; r jsonb; tok text := current_setting('t.tok'); begin
  execute 'set local role anon';
  j := public.gallery_open(tok);
  perform t.ok('Çift','Bağlantıyla galeri açılır', j->>'title' = 'Test Çift 1', '');
  perform t.ok('Çift','Bütün dosyalar sırayla gelir', jsonb_array_length(j->'files')=10 and j->'files'->0->>'name'='IA7A1001.jpg', '');
  perform t.ok('Çift','Drive klasör kimliği ve geri sayım tarihi gelir', j->>'drive_folder_id'='FOLDER1' and (j->>'event_date')::date = current_date+12, '');
  perform t.ok('Çift','Paket sınırı bilgisi gelir', (j->>'max_select')::int = 3, '');
  begin j := public.gallery_open('yanlis-anahtar-0000000'); ok := false; exception when others then ok := sqlerrm = 'galeri_yok'; end;
  perform t.ok('Çift','Yanlış bağlantı hiçbir şey göstermez', ok, '');
  begin j := public.gallery_open(''); ok := false; exception when others then ok := true; end;
  perform t.ok('Çift','Boş anahtar reddedilir', ok, '');
  n := public.gallery_pick(tok, 'F1', true, '');
  n := public.gallery_pick(tok, 'F2', true, 'Albüm kapağı olsun');
  n := public.gallery_pick(tok, 'F7', true, '');
  n := public.gallery_pick(tok, 'F7', true, '');      -- iki kez seçmek çift kayıt yapmaz
  perform t.ok('Çift','Seçim kaydedilir, aynı foto iki kez sayılmaz', n=3, n||' seçili');
  n := public.gallery_pick(tok, 'F1', false);
  perform t.ok('Çift','Seçim geri alınır', n=2, n||' seçili');
  begin n := public.gallery_pick(tok, 'BASKA_DOSYA', true); ok := false; exception when others then ok := sqlerrm='dosya_yok'; end;
  perform t.ok('Çift','Galeride olmayan dosya seçilemez', ok, '');
  n := public.gallery_pick(tok, 'F3', true, repeat('x', 900));
  j := public.gallery_open(tok);
  perform t.ok('Çift','Not 500 karakterle sınırlı', (select max(length(e->>'note')) from jsonb_array_elements(j->'picks') e) = 500, '');
  perform t.ok('Çift','İkinci cihaz aynı seçimi görür (gelin ve damat)', jsonb_array_length(j->'picks')=3, '');
  r := public.gallery_submit(tok, 'Elif', 'Teşekkürler');
  perform t.ok('Çift','Seçim gönderilir (1. tur)', (r->>'round')::int=1 and (r->>'count')::int=3, r::text);
  n := public.gallery_pick(tok, 'F9', true);
  r := public.gallery_submit(tok, 'Erhan', '');
  perform t.ok('Çift','Değişiklik ikinci tur olarak gelir', (r->>'round')::int=2 and (r->>'count')::int=4, r::text);
end $$;

-- Kapalı ve süresi dolmuş galeri açılmaz
do $$ declare ok boolean; t1 text; t2 text; j jsonb; begin
  select token into t1 from galleries where title='Kapalı galeri';
  select token into t2 from galleries where title='Süresi dolmuş';
  execute 'set local role anon';
  begin j := public.gallery_open(t1); ok := false; exception when others then ok := true; end;
  perform t.ok('Çift','Kapatılan galeri açılmaz', ok, '');
  begin j := public.gallery_open(t2); ok := false; exception when others then ok := true; end;
  perform t.ok('Çift','Süresi dolan galeri açılmaz', ok, '');
end $$;

-- Yönetici kilitler: çift bakabilir ama seçimi değiştiremez; bağlantı yenilenince eskisi çalışmaz
do $$ declare ok boolean; j jsonb; newtok text; c int; s jsonb; tok text := current_setting('t.tok'); gid uuid := current_setting('t.gid')::uuid; begin
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000001',true);
  execute 'set local role authenticated';
  select items into s from gallery_selections where gallery_id=gid and round=2;
  perform t.ok('Yönetim','Yönetici seçimde yalnızca dosya adlarını ve notları görür', s->0->>'name'='IA7A1002.jpg' and s->0->>'note'='Albüm kapağı olsun', s::text);
  update galleries set status='kilitli' where id=gid;
  execute 'reset role'; execute 'set local role anon';
  j := public.gallery_open(tok);
  perform t.ok('Çift','Kilitli galeri görüntülenir', j->>'status'='kilitli', '');
  begin perform public.gallery_pick(tok, 'F4', true); ok := false; exception when others then ok := sqlerrm='secim_kapali'; end;
  perform t.ok('Çift','Kilitli galeride seçim değişmez', ok, '');
  begin perform public.gallery_submit(tok); ok := false; exception when others then ok := sqlerrm='secim_kapali'; end;
  perform t.ok('Çift','Kilitli galeride tekrar gönderilemez', ok, '');
  execute 'reset role';
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000001',true);
  execute 'set local role authenticated';
  newtok := public.gallery_renew_token(gid);
  execute 'reset role'; execute 'set local role anon';
  begin j := public.gallery_open(tok); ok := false; exception when others then ok := true; end;
  perform t.ok('Yönetim','Bağlantı yenilenince eski bağlantı çalışmaz', ok and newtok <> tok, '');
  j := public.gallery_open(newtok);
  perform t.ok('Yönetim','Yeni bağlantı aynı seçimle açılır', jsonb_array_length(j->'picks')=4, '');
  begin perform public.gallery_renew_token(gid); ok := false; exception when insufficient_privilege then ok := true; end;
  perform t.ok('Güvenlik','Giriş yapmamış kişi bağlantı yenileyemez', ok, '');
end $$;

-- Personel ve iki aşamalı doğrulama
do $$ declare c int; ok boolean; begin
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000003',true);
  execute 'set local role authenticated';
  select count(*) into c from galleries;
  perform t.ok('Güvenlik','Personel galerileri göremez', c=0, c||'');
  select count(*) into c from gallery_settings;
  perform t.ok('Güvenlik','Personel Drive anahtarını göremez', c=0, '');
  begin insert into galleries(title, drive_folder_id) values ('x','y'); ok := false; exception when others then ok := true; end;
  perform t.ok('Güvenlik','Personel galeri açamaz', ok, '');
  execute 'reset role';
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000005',true);
  perform set_config('request.jwt.claims','{"aal":"aal1"}',true);
  execute 'set local role authenticated';
  select count(*) into c from galleries;
  perform t.ok('Güvenlik','2FA kurmuş yönetici kod girmeden galerileri göremez', c=0, c||'');
  execute 'reset role';
  perform set_config('request.jwt.claims','{"aal":"aal2"}',true);
  execute 'set local role authenticated';
  select count(*) into c from galleries;
  perform t.ok('Güvenlik','Kodu girince galerileri görür', c=3, c||'');
  execute 'reset role';
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"aal":"aal1"}',true);
  execute 'set local role authenticated';
  update gallery_settings set drive_api_key='x';
  get diagnostics c = row_count;
  perform t.ok('Güvenlik','Yetkili kullanıcı Drive anahtarını değiştiremez (yalnız yönetici)', c=0, '');
  execute 'reset role';
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000001',true);
  execute 'set local role authenticated';
  update gallery_settings set drive_api_key='AIzaTEST', notify_whatsapp='905306771903';
  get diagnostics c = row_count;
  perform t.ok('Yönetim','Yönetici ayarları kaydeder', c=1, '');
end $$;

-- İşlem geçmişi ve Drive'dan silinen dosya
do $$ declare c int; gid uuid := current_setting('t.gid')::uuid; begin
  select count(*) into c from audit_log where table_name='galleries';
  perform t.ok('Yönetim','Galeri işlemleri işlem geçmişine yazılır', c>=3, c||'');
  delete from gallery_files where gallery_id=gid and file_id='F9';
  select count(*) into c from gallery_picks where gallery_id=gid;
  perform t.ok('Yönetim','Drive''dan kaldırılan dosya güncel seçimden düşer, gönderilmiş tur kalır', c=3 and (select item_count from gallery_selections where gallery_id=gid and round=2)=4, c||'');
end $$;
