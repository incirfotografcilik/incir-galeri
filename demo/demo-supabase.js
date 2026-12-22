// Örnek galeri için tarayıcı içinde çalışan sahte veri katmanı (sunucu yok, gerçek kayıt yok)
const today = new Date(); today.setDate(today.getDate() + 14);
const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
const secs = [["Hazırlık", 6, 1391], ["Dış Çekim", 10, 1450], ["Düğün", 8, 1602]];
let n = 0;
const files = [];
for (const [section, count, start] of secs) for (let i = 0; i < count; i++) { n++; files.push({ id: `o${String(n).padStart(2, "0")}.jpg`, name: `IA7A${start + i}.JPG`, kind: "foto", section, w: n % 4 ? 1200 : 800, h: n % 4 ? 800 : 1200 }); }
let picks = new Map([["o03.jpg", ""], ["o08.jpg", "Albüm kapağı olabilir"]]);
let round = null;
const G = { title: "Elif & Erhan", shoot_kind: "Düğün", event_date: iso, welcome_text: "Sevgili Elif ve Erhan, çekimimizden en sevdiğiniz kareleri seçmenizi bekliyoruz.",
  cover_file_id: "o12.jpg", max_select: 10, allow_download: true, status: "acik", drive_folder_id: "ORNEK",
  studio: { name: "İncir Fotoğrafçılık", logo_url: null }, notify_whatsapp: "905306771903" };
const ok = (data) => Promise.resolve({ data, error: null });
export function createClient() {
  return { rpc(fn, a) {
    if (fn === "gallery_open") return ok({ ...G, files, picks: [...picks].map(([id, note]) => ({ id, note })), last_round: round });
    if (fn === "gallery_picks") return ok({ status: G.status, picks: [...picks].map(([id, note]) => ({ id, note })), last_round: round });
    if (fn === "gallery_pick") { a.p_on ? picks.set(a.p_file_id, a.p_note || "") : picks.delete(a.p_file_id); return new Promise((r) => setTimeout(() => r({ data: picks.size, error: null }), 120)); }
    if (fn === "gallery_submit") { round = (round || 0) + 1; return ok({ round, count: picks.size }); }
    return Promise.resolve({ data: null, error: { message: "yok" } });
  } };
}
