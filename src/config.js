// Ayarlar public/config.js dosyasından gelir (window.GALERI_CONFIG). Gizli bilgi içermez:
// Supabase adresi ve herkese açık (publishable/anon) anahtar zaten tarayıcıda görünür olacak şekilde tasarlandı.
const c = (typeof window !== "undefined" && window.GALERI_CONFIG) || {};
export const CFG = {
  supabaseUrl: c.supabaseUrl || "",
  supabaseKey: c.supabaseKey || "",
  // Testte yerel taklit sunucuya yönlendirmek için; gerçek kullanımda boş kalır
  driveApiBase: c.driveApiBase || "https://www.googleapis.com/drive/v3",
  thumbBase: c.thumbBase || "",
  downloadBase: c.downloadBase || "",
  previewBase: c.previewBase || "",
  demoToken: c.demoToken || "",
};
