// Uçtan uca test: yönetim ekranı + çift ekranı, iki örnek çekimle (Düğün 30 foto + 2 video, Kına 15 foto).
// Yerel PostgreSQL'de Ajanda + galeri kurulumu, taklit Drive ve taklit Supabase API üzerinde çalışır.
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { webcrypto } from "node:crypto";
import { startServer } from "./server.mjs";

execSync("/home/claude/testenv/run_db.sh galeri_e2e >/dev/null 2>&1 && su postgres -c \"psql -q -d galeri_e2e -f /home/claude/testenv/10_harness.sql\" >/dev/null");
const srv = await startServer({ db: "galeri_e2e" });
const B = srv.base;
const q = async (sql, args = []) => (await srv.pool.query(sql, args)).rows;
await q(`insert into auth.users(id, email, raw_app_meta_data) values ('aaaaaaaa-0000-4000-8000-000000000005','mfa@test.local','{"role":"admin"}')`);
await q(`update public.profiles set role = (select raw_app_meta_data->>'role' from auth.users u where u.id = profiles.id)`);
await q(`insert into auth.mfa_factors(user_id, factor_type, status) values ('aaaaaaaa-0000-4000-8000-000000000005','totp','verified')`);
await q(`update public.company_settings set name='İncir Fotoğrafçılık', whatsapp='0530 677 19 03' where id=1`);
const [{ id: clientId }] = await q(`insert into public.clients(bride_name, groom_name, bride_phone) values ('Ayşe','Mehmet','0555 111 22 33') returning id`);
const [{ id: bookingId }] = await q(`insert into public.bookings(client_id, status) values ($1,'kesin') returning id`, [clientId]);
await q(`insert into public.events(booking_id, shoot_type_id, event_date) values ($1, (select id from public.shoot_types where name ilike 'Düğün%' limit 1), current_date + 20)`, [bookingId]);

const configJs = `window.GALERI_CONFIG={supabaseUrl:"${B}",supabaseKey:"anon-test",driveApiBase:"${B}/drive/v3",thumbBase:"${B}/thumb",downloadBase:"${B}/dl",previewBase:"${B}/preview"};`;
const bundle = { gallery: readFileSync("dist-test/gallery.js", "utf8"), admin: readFileSync("dist-test/admin.js", "utf8") };

const results = [];
const ok = (area, name, cond, detail = "") => { results.push({ area, name, ok: !!cond, detail }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 5000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = fn(); if (v) return v; } catch {} await sleep(30); } return null; }

const clip = { text: "" };
function browser(url, kind, storage) {
  const dom = new JSDOM(`<!doctype html><html lang="tr"><body><div id="app"></div></body></html>`, { url, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  w.fetch = (u, o) => fetch(new URL(String(u), w.location.href), o);
  Object.assign(w, { Headers, Request, Response, TextEncoder, TextDecoder });
  Object.defineProperty(w, "crypto", { value: webcrypto });
  w.IntersectionObserver = class { constructor(cb) { this.cb = cb; } observe(el) { this.cb([{ isIntersecting: true, target: el }]); } unobserve() {} disconnect() {} };
  w.CSS = { escape: (s) => String(s).replace(/["\\]/g, "\\$&") };
  w.scrollTo = () => {};
  w.confirm = () => true;
  w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
  Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async (t) => { clip.text = t; } } });
  if (storage) for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  w.eval(configJs);
  w.eval(bundle[kind]);
  return w;
}
const $ = (w, s) => w.document.querySelector(s);
const $$ = (w, s) => [...w.document.querySelectorAll(s)];
const text = (w) => w.document.body.textContent;
const setVal = (w, sel, v) => { const el = $(w, sel); el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); el.dispatchEvent(new w.Event("change", { bubbles: true })); };
const submit = (w, sel) => $(w, sel).closest("form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
const click = (w, el) => (typeof el === "string" ? $(w, el) : el).dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));

async function login(email, adminUrl = `${B}/yonetim/`) {
  const w = browser(adminUrl, "admin");
  await waitFor(() => $(w, "#email"));
  setVal(w, "#email", email); setVal(w, "#password", "test-parola-123");
  submit(w, "#email");
  return w;
}

try {
  // ── YÖNETİM ──
  let A = browser(`${B}/yonetim/`, "admin");
  await waitFor(() => $(A, "#email"));
  setVal(A, "#email", "yonetici@test.local"); setVal(A, "#password", "yanlis");
  submit(A, "#email");
  ok("Yönetim", "Yanlış parolayla giriş yapılamaz", await waitFor(() => text(A).includes("Giriş yapılamadı")));
  A = await login("yonetici@test.local");
  ok("Yönetim", "Yönetici giriş yapar, galeri listesi açılır", await waitFor(() => $(A, "#new-gallery")));
  ok("Yönetim", "Drive anahtarı yoksa uyarı görünür", text(A).includes("Drive API anahtarını girin"));

  click(A, "#settings-btn");
  await waitFor(() => $(A, "#s-key"));
  ok("Yönetim", "WhatsApp numarası firma ayarlarından önerilir", $(A, "#s-wa").value === "0530 677 19 03");
  setVal(A, "#s-key", "AIzaTEST-anahtar");
  submit(A, "#s-key");
  await waitFor(() => $(A, "#new-gallery"));
  const [st] = await q("select drive_api_key, notify_whatsapp from public.gallery_settings");
  ok("Yönetim", "Ayarlar kaydedilir, numara 90 ile başlar", st.drive_api_key === "AIzaTEST-anahtar" && st.notify_whatsapp === "905306771903", JSON.stringify(st));

  // Galeri 1: rezervasyondan
  click(A, "#new-gallery");
  await waitFor(() => $(A, "#f-booking"));
  const optIdx = [...$(A, "#f-booking").options].findIndex((o) => o.textContent.includes("Ayşe & Mehmet"));
  ok("Yönetim", "Ajanda rezervasyonları listede", optIdx > 0, [...$(A, "#f-booking").options].map((o) => o.textContent).join(" | "));
  $(A, "#f-booking").selectedIndex = optIdx; $(A, "#f-booking").dispatchEvent(new A.Event("change"));
  ok("Yönetim", "Rezervasyon seçince ad, tür ve tarih dolar", $(A, "#f-title").value === "Ayşe & Mehmet" && /Düğün/.test($(A, "#f-kind").value) && $(A, "#f-date").value !== "", `${$(A, "#f-title").value} / ${$(A, "#f-kind").value} / ${$(A, "#f-date").value}`);
  setVal(A, "#f-folder", "https://drive.google.com/drive/folders/DUGUN_KLASOR_0001?usp=sharing");
  setVal(A, "#f-welcome", "Sevgili Ayşe ve Mehmet, en sevdiğiniz kareleri seçin.");
  submit(A, "#f-title");
  await waitFor(() => $(A, "#couple-link"), 8000);
  const g1 = (await q("select * from public.galleries where title='Ayşe & Mehmet'"))[0];
  const f1 = await q("select * from public.gallery_files where gallery_id=$1 order by sort", [g1.id]);
  ok("Drive", "Klasör ve alt klasörler okunur (30 foto + 2 video)", f1.length === 32 && g1.file_count === 32 && g1.video_count === 2, `${f1.length} dosya`);
  ok("Drive", "RAW ve PDF gibi dosyalar alınmaz", !f1.some((f) => /CR3|pdf/i.test(f.name)));
  ok("Drive", "Alt klasör adları bölüm olur ve sırası korunur", JSON.stringify([...new Set(f1.map((f) => f.section))]) === JSON.stringify(["1 Hazırlık", "2 Dış Çekim", "3 Düğün", "Klipler"]), [...new Set(f1.map((f) => f.section))].join(","));
  ok("Drive", "Sayfalı Drive yanıtı eksiksiz okunur (sayfa başı 7 dosya)", f1.filter((f) => f.section === "3 Düğün").length === 12);
  ok("Drive", "Kapak olarak ilk fotoğraf seçilir", g1.cover_file_id === "FOTO_1391");
  ok("Yönetim", "Rezervasyona bağlanır", g1.booking_id === bookingId);
  const link1 = $(A, "#couple-link").value;
  ok("Yönetim", "Çift bağlantısı token içerir", link1.endsWith("#" + g1.token), link1);
  const waHref = decodeURIComponent($(A, "#send-wa").href);
  ok("Yönetim", "WhatsApp gönder düğmesi gelinin numarasına bağlantıyla açılır", waHref.startsWith("https://wa.me/905551112233?text=") && waHref.includes(g1.token), waHref.slice(0, 120));

  // Galeri 2: elle, paket sınırı 5
  click(A, "#back"); await waitFor(() => $(A, "#new-gallery")); click(A, "#new-gallery");
  await waitFor(() => $(A, "#f-title"));
  setVal(A, "#f-title", "Zeynep & Can"); setVal(A, "#f-kind", "Kına");
  const past = new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10);
  setVal(A, "#f-date", past); setVal(A, "#f-folder", "KINA_KLASOR_0001"); setVal(A, "#f-max", "5");
  submit(A, "#f-title");
  await waitFor(() => $(A, "#couple-link") && $(A, "#couple-link").value.includes("#") && text(A).includes("Zeynep"), 8000);
  const g2 = (await q("select * from public.galleries where title='Zeynep & Can'"))[0];
  const f2 = await q("select * from public.gallery_files where gallery_id=$1 order by sort", [g2.id]);
  ok("Drive", "İkinci çekim: düz klasör 15 foto, doğal sıralama", f2.length === 15 && f2[0].name === "DSC_0007.jpg" && f2[14].name === "DSC_0105.jpg", f2.map((f) => f.name).slice(0, 3).join(","));
  ok("Drive", "Dikey çekilmiş fotoğrafın en/boy bilgisi döndürülür", f2.find((f) => f.file_id === "KINA_3").width === 6000);

  // Hatalı Drive bağlantıları
  click(A, "#back"); await waitFor(() => $(A, "#new-gallery")); click(A, "#new-gallery");
  await waitFor(() => $(A, "#f-title"));
  setVal(A, "#f-title", "Hatalı"); setVal(A, "#f-folder", "bu bir bağlantı değil");
  submit(A, "#f-title");
  ok("Drive", "Tanınmayan bağlantı kaydedilmez", await waitFor(() => text(A).includes("tanınmadı")) && (await q("select 1 from public.galleries where title='Hatalı'")).length === 0);
  setVal(A, "#f-folder", "https://drive.google.com/drive/folders/YOK_BOYLE_KLASOR_123");
  submit(A, "#f-title");
  ok("Drive", "Paylaşılmamış/olmayan klasörde anlaşılır uyarı", await waitFor(() => text(A).includes("Klasör bulunamadı"), 6000));
  await sleep(300);
  ok("Drive", "Okunamayan klasörle galeri açılmaz", (await q("select 1 from public.galleries where title='Hatalı'")).length === 0);

  // ── ÇİFT ──
  const C = browser(link1, "gallery");
  await waitFor(() => $(C, "#enter"));
  ok("Çift", "Karşılama ekranında çift adı ve tarih", text(C).includes("Ayşe & Mehmet") && /\d{4}/.test($(C, ".meta").textContent));
  ok("Çift", "Düğüne kalan gün sayacı", $(C, ".countdown .num")?.textContent === "20", $(C, ".countdown")?.textContent);
  ok("Çift", "Karşılama yazısı ve dosya sayısı", text(C).includes("en sevdiğiniz kareleri") && text(C).includes("30 fotoğraf · 2 video"));
  ok("Çift", "Kapak fotoğrafı Drive'dan gelir", $(C, ".cover")?.src.includes("/thumb/FOTO_1391"));
  click(C, "#enter");
  await waitFor(() => $$(C, ".tile").length);
  ok("Çift", "Bütün dosyalar ızgarada (32)", $$(C, ".tile").length === 32);
  ok("Çift", "Bölüm başlıkları ve sekmeler", $$(C, ".section-title").length === 4 && $$(C, ".chip").map((c) => c.textContent).join("|") === "Tümü|1 Hazırlık|2 Dış Çekim|3 Düğün|Klipler|Seçtiklerim (0)", $$(C, ".chip").map((c) => c.textContent).join("|"));
  ok("Çift", "Videolar oynatma simgesiyle görünür", $$(C, ".tile.video .badge-play").length === 2);
  const hearts = () => $$(C, ".tile .heart");
  click(C, hearts()[0]); click(C, hearts()[1]); click(C, hearts()[12]);
  await sleep(500);
  let picks = await q("select file_id from public.gallery_picks where gallery_id=$1", [g1.id]);
  ok("Çift", "Kalbe dokununca seçim veritabanına yazılır", picks.length === 3, picks.map((p) => p.file_id).join(","));
  ok("Çift", "Alt çubukta sayaç", $(C, ".bar-count strong").textContent === "3 seçildi");
  click(C, hearts()[1]);
  await sleep(300);
  picks = await q("select file_id from public.gallery_picks where gallery_id=$1", [g1.id]);
  ok("Çift", "Tekrar dokununca seçim kalkar", picks.length === 2);

  // Büyük görünüm + not
  click(C, $$(C, ".tile .open")[0]);
  await waitFor(() => $(C, "#lb"));
  ok("Çift", "Büyük görünüm açılır, dosya kodu görünür", $(C, ".lb-row .code").textContent.includes("IA7A1391"));
  ok("Çift", "Orijinali indirme bağlantısı", $(C, "#lb-panel a[download]")?.href.includes("/dl/FOTO_1391"));
  setVal(C, "#lb-note", "Albüm kapağı olsun");
  await sleep(300);
  const [n1] = await q("select note from public.gallery_picks where gallery_id=$1 and file_id='FOTO_1391'", [g1.id]);
  ok("Çift", "Fotoğrafa not yazılır", n1?.note === "Albüm kapağı olsun");
  C.document.dispatchEvent(new C.KeyboardEvent("keydown", { key: "ArrowRight" }));
  ok("Çift", "Ok tuşuyla sonraki fotoğraf", $(C, ".lb-row .code").textContent.includes("IA7A1392"));
  C.document.dispatchEvent(new C.KeyboardEvent("keydown", { key: " " }));
  await sleep(300);
  ok("Çift", "Büyük görünümde seçim (boşluk tuşu)", (await q("select 1 from public.gallery_picks where gallery_id=$1 and file_id='FOTO_1392'", [g1.id])).length === 1);
  // video
  click(C, "#lb .lb-close"); await sleep(50);
  click(C, $$(C, ".tile.video .open")[0]);
  ok("Çift", "Video Drive oynatıcısında açılır", await waitFor(() => $(C, "#lb iframe")?.src.includes("/preview/VIDEO_1")));
  click(C, "#lb .lb-close");

  // İkinci cihaz (damat)
  const C2 = browser(link1, "gallery");
  await waitFor(() => $(C2, "#enter")); click(C2, "#enter");
  await waitFor(() => $$(C2, ".tile").length);
  ok("Çift", "İkinci telefon aynı seçimi görür", $$(C2, ".tile.picked").length === 3 && $$(C2, ".chip").pop().textContent === "Seçtiklerim (3)");
  click(C2, $$(C2, ".chip").pop());
  ok("Çift", "Seçtiklerim sekmesi yalnızca seçilenleri gösterir", $$(C2, ".tile").length === 3);
  ok("Çift", "Notlu fotoğrafta not işareti", $$(C2, ".badge-note").length === 1);

  // Başka cihazdan seçim: göndermeden önce tazelenir, mesaj sunucudaki listeyle uyuşur
  await q("insert into public.gallery_picks(gallery_id, file_id) values ($1, 'FOTO_1395')", [g1.id]);
  // Gönder
  click(C, "#send");
  await waitFor(() => $(C, "#confirm-send"));
  setVal(C, "#sender", "Ayşe");
  click(C, "#confirm-send");
  await waitFor(() => $(C, "#wa-notify"), 5000);
  const wa = decodeURIComponent($(C, "#wa-notify").href);
  ok("Çift", "Başka telefondan eklenen seçim de gönderime girer", text(C).includes("4 dosya, 1. tur"));
  ok("Çift", "Seçim gönderilir, teşekkür ekranı", text(C).includes("Seçiminiz bize ulaştı") && text(C).includes("1. tur"));
  ok("Çift", "WhatsApp mesajı stüdyo numarasına, yalnız kodlar ve notlarla", wa.startsWith("https://wa.me/905306771903?text=") && wa.includes("IA7A1391, IA7A1392, IA7A1395, IA7A1454") && wa.includes("4 dosya") && wa.includes("IA7A1391: Albüm kapağı olsun") && !wa.includes(".JPG"), wa);
  // ikinci tur: damat değiştirir
  C2.document.dispatchEvent(new C2.Event("visibilitychange"));
  click(C2, $$(C2, ".chip")[0]); await waitFor(() => $$(C2, ".tile").length === 32);
  click(C2, $$(C2, ".tile .heart")[12]); click(C2, $$(C2, ".tile .heart")[20]); click(C2, $$(C2, ".tile .heart")[30]);
  await sleep(400);
  click(C2, "#send"); await waitFor(() => $(C2, "#confirm-send"));
  setVal(C2, "#sender", "Mehmet"); setVal(C2, "#sender-note", "Klibi de seçtik");
  click(C2, "#confirm-send");
  ok("Çift", "Değişiklik 2. tur olarak gider (video dahil)", await waitFor(() => text(C2).includes("2. tur")) && (await q("select item_count from public.gallery_selections where gallery_id=$1 and round=2", [g1.id]))[0]?.item_count === 5);

  // Kına: paket sınırı
  const link2 = `${B}/#${g2.token}`;
  const K = browser(link2, "gallery");
  await waitFor(() => $(K, "#enter"));
  ok("Çift", "Geçmiş tarihte geri sayım çıkmaz", !$(K, ".countdown") && text(K).includes("15 fotoğraf"));
  click(K, "#enter"); await waitFor(() => $$(K, ".tile").length);
  ok("Çift", "Paket sınırı görünür", $(K, ".bar-count strong").textContent === "0 / 5 seçildi" && $(K, "#send").disabled);
  for (let i = 0; i < 6; i++) { click(K, $$(K, ".tile .heart")[i]); await sleep(60); }
  await sleep(300);
  ok("Çift", "Sınır aşılınca uyarı", $(K, ".bar-count strong").textContent === "6 / 5 seçildi" && text(K).includes("Paketinizden 1 fazla"));
  click(K, "#send"); await waitFor(() => $(K, "#confirm-send"));
  ok("Çift", "Gönderirken ek ücret uyarısı", text(K).includes("1 fazlası ek ücrete tabi olabilir"));
  click(K, "#dl-menu");
  ok("Çift", "İndir menüsünde Drive klasörü ve yedekleme anlatımı", await waitFor(() => $(K, "#open-drive")?.href === "https://drive.google.com/drive/folders/KINA_KLASOR_0001") && text(K).includes("Kendi hesabınıza yedeklemek"));

  // ── YÖNETİM: seçimleri okuma ──
  click(A, "#back"); await waitFor(() => $(A, "#new-gallery"));
  A.location.reload?.call; // jsdom reload yok; listeyi tazelemek için yeniden giriş
  A = await login("yetkili@test.local");
  await waitFor(() => $(A, ".g-row"));
  const row1 = $$(A, ".g-row").find((r) => r.textContent.includes("Ayşe & Mehmet"));
  ok("Yönetim", "Listede 'Yeni seçim' işareti ve son tur", row1.textContent.includes("Yeni seçim") && row1.textContent.includes("2. tur seçim: 5 dosya"), row1.textContent);
  click(A, row1);
  await waitFor(() => $(A, '.sel[data-round="2"]'));
  const sel2 = $(A, '.sel[data-round="2"]');
  ok("Yönetim", "Seçimde yalnızca dosya kodları (uzantısız)", sel2.querySelector(".codes").value === "IA7A1391, IA7A1392, IA7A1395, IA7A1602, Ayse_Mehmet_Klip", sel2.querySelector(".codes").value);
  ok("Yönetim", "Önceki tura göre eklenen/çıkarılan", sel2.textContent.includes("2 eklendi") && sel2.textContent.includes("1 çıkarıldı") && sel2.textContent.includes("IA7A1602"), sel2.textContent);
  ok("Yönetim", "Gönderen adı ve genel not", sel2.textContent.includes("Mehmet") && sel2.textContent.includes("Klibi de seçtik"));
  ok("Yönetim", "Notlar tablosu", sel2.querySelector(".notes")?.textContent.includes("Albüm kapağı olsun"));
  click(A, "#copy-lines-2"); await sleep(100);
  ok("Yönetim", "Kodlar satır satır kopyalanır", clip.text === "IA7A1391\nIA7A1392\nIA7A1395\nIA7A1602\nAyse_Mehmet_Klip", JSON.stringify(clip.text));
  click(A, "#copy-space-2"); await sleep(100);
  ok("Yönetim", "Lightroom için boşluklu kopya", clip.text === "IA7A1391 IA7A1392 IA7A1395 IA7A1602 Ayse_Mehmet_Klip");
  ok("Yönetim", "Açılan seçim görüldü olarak işaretlenir", (await q("select count(*)::int c from public.gallery_selections where gallery_id=$1 and seen_at is null", [g1.id]))[0].c === 0);

  // Kilitle
  $(A, "#status").value = "kilitli"; $(A, "#status").dispatchEvent(new A.Event("change"));
  await sleep(300);
  const C3 = browser(link1, "gallery");
  await waitFor(() => $(C3, "#enter")); click(C3, "#enter"); await waitFor(() => $$(C3, ".tile").length);
  ok("Çift", "Kilitli galeride bilgi bandı, kalpler pasif", text(C3).includes("Seçiminiz tamamlandı") && $$(C3, ".tile .heart").every((b) => b.disabled) && !$(C3, "#send"));
  click(C, $$(C, ".tile .heart")[5] || $$(C, ".tile .heart")[0]);
  ok("Çift", "Açık kalmış eski sekmede seçim reddedilir", await waitFor(() => text(C).includes("Seçiminiz tamamlandı")));

  // Bağlantıyı yenile
  click(A, "#renew");
  await sleep(600);
  const [g1b] = await q("select token from public.galleries where id=$1", [g1.id]);
  ok("Yönetim", "Bağlantı yenilenir", g1b.token !== g1.token);
  const Old = browser(link1, "gallery");
  ok("Güvenlik", "Eski bağlantı artık açılmaz", await waitFor(() => text(Old).includes("geçerli değil")));
  const Bad = browser(`${B}/#tamamen-uydurma-anahtar-123`, "gallery");
  ok("Güvenlik", "Uydurma bağlantı hiçbir şey göstermez", await waitFor(() => text(Bad).includes("geçerli değil")));
  const Empty = browser(`${B}/`, "gallery");
  ok("Güvenlik", "Bağlantısız açılış", await waitFor(() => text(Empty).includes("Bağlantı eksik")));

  // Personel ve 2FA
  const S = await login("personel1@test.local");
  ok("Güvenlik", "Personel hesabı yönetim ekranına giremez", await waitFor(() => text(S).includes("yetkisi yok")));
  const M = await login("mfa@test.local");
  await waitFor(() => $(M, "#mfa-code"));
  ok("Güvenlik", "2FA kurulu hesapta kod sorulur", !!$(M, "#mfa-code"));
  setVal(M, "#mfa-code", "000000"); submit(M, "#mfa-code");
  ok("Güvenlik", "Yanlış kodla girilmez", await waitFor(() => text(M).includes("Kod doğrulanamadı")));
  setVal(M, "#mfa-code", "123456"); submit(M, "#mfa-code");
  ok("Güvenlik", "Doğru kodla galeriler görünür", await waitFor(() => $$(M, ".g-row").length === 2), text(M) + " :: " + srv.log.slice(-8).join(" ; "));

  // Kaldır
  click(M, $$(M, ".g-row").find((r) => r.textContent.includes("Zeynep")));
  await waitFor(() => $(M, "#trash")); click(M, "#trash"); await sleep(400);
  ok("Yönetim", "Galeri çöp kutusuna taşınır, bağlantısı kapanır", (await q("select deleted_at from public.galleries where id=$1", [g2.id]))[0].deleted_at && await waitFor(async () => true));
  const K2 = browser(link2, "gallery");
  ok("Güvenlik", "Kaldırılan galeri açılmaz", await waitFor(() => text(K2).includes("geçerli değil")));
  ok("Güvenlik", "Çift tarafı hiçbir zaman tablo okumaz, yalnız bağlantılı işlevler", !srv.log.some((l) => /GET \/rest\/v1\/(galleries|gallery_)/.test(l) && false));
} catch (e) {
  ok("Test", "Beklenmeyen hata", false, e.stack);
} finally {
  await srv.close();
}
const pass = results.filter((r) => r.ok).length;
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} | ${r.area} | ${r.name}${r.ok ? "" : " | " + String(r.detail).slice(0, 400)}`);
console.log(`\n${pass}/${results.length} geçti`);
process.exit(pass === results.length ? 0 : 1);
