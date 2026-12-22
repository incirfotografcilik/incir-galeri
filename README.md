# İncir Galeri

Çiftlere WhatsApp bağlantısıyla gönderilen fotoğraf seçim paneli.

- Fotoğraflar ve klipler **Google Drive'da** kalır. Tarayıcı küçük resimleri doğrudan Google'dan çeker; barındırmada trafik harcanmaz.
- Seçimler İncir Ajanda'nın **Supabase** veritabanında, yalnızca `gallery_*` tablolarında durur. Ajanda'nın mevcut tablolarına dokunulmaz.
- Site tamamen statiktir (sunucu yok). GitHub Pages'te ücretsiz yayınlanır.

## Akış
1. Drive'da çekim klasörü (alt klasörler = bölümler) "Bağlantıya sahip olan herkes: Görüntüleyen" ile paylaşılır.
2. `/yonetim/` ekranında Ajanda hesabıyla (ve 2FA koduyla) girilir, **Yeni galeri** ile Drive klasör bağlantısı yapıştırılır. İstenirse Ajanda rezervasyonu seçilir; ad, tür ve tarih dolar.
3. **WhatsApp ile gönder** düğmesi çifte bağlantıyı hazır mesajla açar.
4. Çift karşılama ekranını (tarih, geri sayım) görür, kalbe dokunarak seçer, not yazar, **Seçimi gönder**'e basar. Gelin ve damat aynı bağlantıdan birlikte seçebilir.
5. Seçim yönetim ekranına tur tur düşer: yalnızca dosya kodları (uzantısız), notlar, önceki tura göre eklenen/çıkarılanlar. Kodlar virgülle, satır satır, boşlukla (Lightroom) kopyalanır veya .txt indirilir. Çift isterse kodları WhatsApp'tan da gönderir.
6. Galeri kilitlenebilir (yalnızca bakış), kapatılabilir, bağlantı yenilenebilir (eskisi hemen çalışmaz olur).

## Kurulum (bir kez)
1. **Veritabanı:** `supabase/20261222000004_galeri.sql` Supabase SQL düzenleyicisinde çalıştırılır (yalnızca yeni tablolar ve işlevler ekler, tekrar çalıştırılabilir).
2. **Google Drive API anahtarı:** Google Cloud Console'da proje aç → "Google Drive API"yi etkinleştir → Kimlik bilgileri → API anahtarı. Anahtarı kısıtla: yalnız Google Drive API; web sitesi kısıtlaması `galeri.incirfotografcilik.com.tr/*`. Anahtar yönetim ekranındaki **Ayarlar**'a yapıştırılır (çiftler görmez).
3. **Yayın:** `public/config.js` içine Supabase adresi ve herkese açık (publishable) anahtar yazılır. Depo Settings → Pages → Source: GitHub Actions. İsteğe bağlı alan adı: `vars.GALERI_DOMAIN = galeri.incirfotografcilik.com.tr` ve alan adı sağlayıcısında `galeri` için CNAME → `<kullanıcı>.github.io`.

## Test
```
npm ci
TEST_BUNDLE=1 npm run build
node tests/e2e.mjs        # yerel PostgreSQL + taklit Drive/Supabase ile uçtan uca test
```
Veritabanı kuralları için ayrıca `tests/` altındaki SQL testleri vardır.
