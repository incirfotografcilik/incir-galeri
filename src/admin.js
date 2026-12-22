import { createClient } from "@supabase/supabase-js";
import { CFG } from "./config.js";
import { listFolderTree, parseFolderId, folderUrl, thumbUrl, codeOf } from "./drive.js";
import { $, h, toast, fmtDate, fmtDateTime, waLink, copyText, ICON } from "./util.js";

const sb = createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, storageKey: "incir-galeri-yonetim" } });
const app = $("#app");
const A = { user: null, role: null, settings: null, company: null, galleries: [], picks: {}, sels: {} };

const err = (e) => toast(e?.message || String(e), "err");

// ── Giriş ve iki aşamalı doğrulama ──
async function start() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return renderLogin();
  A.user = data.session.user;
  const aal = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal.data?.nextLevel === "aal2" && aal.data?.currentLevel !== "aal2") return renderMfa();
  const { data: prof } = await sb.from("profiles").select("role").eq("id", A.user.id).maybeSingle();
  A.role = prof?.role;
  if (!["admin", "manager"].includes(A.role)) {
    app.replaceChildren(h("div", { class: "card narrow" }, h("p", {}, "Bu hesabın galeri yönetimi yetkisi yok."), h("button", { class: "btn ghost", onclick: logout }, "Çıkış")));
    return;
  }
  await loadAll();
  renderList();
}

function renderLogin() {
  const email = h("input", { id: "email", type: "email", placeholder: "E-posta", autocomplete: "username", required: true });
  const pass = h("input", { id: "password", type: "password", placeholder: "Parola", autocomplete: "current-password", required: true });
  const form = h("form", { class: "card narrow", onsubmit: async (e) => {
    e.preventDefault();
    const b = form.querySelector("button"); b.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
    b.disabled = false;
    if (error) return toast("Giriş yapılamadı. E-posta ve parolayı kontrol edin.", "err");
    start();
  } },
    h("div", { class: "wordmark" }, "İncir Galeri"),
    h("p", { class: "small" }, "İncir Ajanda hesabınızla giriş yapın."),
    email, pass, h("button", { class: "btn primary big", type: "submit" }, "Giriş"));
  app.replaceChildren(form);
}

async function renderMfa() {
  const { data } = await sb.auth.mfa.listFactors();
  const factor = data?.totp?.find((f) => f.status === "verified");
  const code = h("input", { id: "mfa-code", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6", placeholder: "6 haneli kod" });
  const form = h("form", { class: "card narrow", onsubmit: async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.value.trim() });
    if (error) return toast("Kod doğrulanamadı, tekrar deneyin.", "err");
    start();
  } },
    h("div", { class: "wordmark" }, "İncir Galeri"),
    h("p", {}, "Doğrulama uygulamanızdaki kodu girin."), code,
    h("button", { class: "btn primary big", type: "submit" }, "Doğrula"),
    h("button", { class: "btn ghost", type: "button", onclick: logout }, "Çıkış"));
  app.replaceChildren(form);
  code.focus();
}

async function logout() { await sb.auth.signOut(); location.reload(); }

// ── Veriler ──
async function loadAll() {
  const [g, s, c, p, sel] = await Promise.all([
    sb.from("galleries").select("*").is("deleted_at", null).order("created_at", { ascending: false }),
    sb.from("gallery_settings").select("*").eq("id", 1).maybeSingle(),
    sb.from("company_settings").select("name, whatsapp, phone, logo_url").eq("id", 1).maybeSingle(),
    sb.from("gallery_picks").select("gallery_id"),
    sb.from("gallery_selections").select("id, gallery_id, round, item_count, submitted_at, seen_at").order("round", { ascending: false }),
  ]);
  for (const r of [g, s, c, p, sel]) if (r.error) throw r.error;
  A.galleries = g.data; A.settings = s.data || {}; A.company = c.data || {};
  A.picks = {}; for (const r of p.data) A.picks[r.gallery_id] = (A.picks[r.gallery_id] || 0) + 1;
  A.sels = {}; for (const r of sel.data) (A.sels[r.gallery_id] ||= []).push(r);
}

const linkOf = (g) => `${(A.settings.base_url || location.origin + "/").replace(/\/?$/, "/")}#${g.token}`;
const STATUS = { acik: "Seçime açık", kilitli: "Kilitli (yalnızca bakış)", kapali: "Kapalı" };

function topbar(title, back) {
  return h("header", { class: "admin-top" },
    back ? h("button", { class: "btn ghost sm", id: "back", onclick: back }, "‹ Galeriler") : h("div", { class: "wordmark sm" }, "İncir Galeri"),
    h("strong", {}, title),
    h("div", { class: "admin-actions" },
      A.role === "admin" ? h("button", { class: "btn ghost sm", id: "settings-btn", onclick: renderSettings }, "Ayarlar") : null,
      h("button", { class: "btn ghost sm", onclick: logout }, "Çıkış")));
}

function renderList() {
  const newSel = (g) => (A.sels[g.id] || []).find((s) => !s.seen_at);
  const rows = A.galleries.map((g) => {
    const last = (A.sels[g.id] || [])[0];
    return h("button", { class: "g-row", dataset: { id: g.id }, onclick: () => renderDetail(g.id) },
      h("div", { class: "g-thumb" }, g.cover_file_id ? h("img", { src: thumbUrl(g.cover_file_id, 200), alt: "" }) : null),
      h("div", { class: "g-main" },
        h("strong", {}, g.title),
        h("span", { class: "small" }, [g.shoot_kind, fmtDate(g.event_date), `${g.file_count} dosya`].filter(Boolean).join(" · ")),
        h("span", { class: "small" }, last ? `${last.round}. tur seçim: ${last.item_count} dosya, ${fmtDateTime(last.submitted_at)}` : `${A.picks[g.id] || 0} seçili, henüz gönderilmedi`)),
      h("div", { class: "g-side" },
        newSel(g) ? h("span", { class: "pill new" }, "Yeni seçim") : null,
        h("span", { class: `pill ${g.status}` }, STATUS[g.status])));
  });
  app.replaceChildren(topbar("Galeriler"),
    h("main", { class: "admin" },
      !A.settings.drive_api_key ? h("div", { class: "banner warn" }, "Drive bağlantısı için Ayarlar'a Google Drive API anahtarını girin.") : null,
      h("div", { class: "row-between" }, h("h2", {}, `${A.galleries.length} galeri`), h("button", { class: "btn primary", id: "new-gallery", onclick: () => renderForm() }, "+ Yeni galeri")),
      rows.length ? h("div", { class: "g-list" }, rows) : h("p", { class: "empty" }, "Henüz galeri yok. Yeni galeri ile ilk çekimi ekleyin.")));
}

// ── Galeri formu ──
async function bookingOptions() {
  const today = new Date(); const from = new Date(today - 150 * 864e5).toISOString().slice(0, 10); const to = new Date(+today + 500 * 864e5).toISOString().slice(0, 10);
  const [ev, bk, cl, st] = await Promise.all([
    sb.from("events").select("booking_id, event_date, shoot_type_id").is("deleted_at", null).gte("event_date", from).lte("event_date", to).order("event_date"),
    sb.from("bookings").select("id, booking_no, client_id, status").is("deleted_at", null),
    sb.from("clients").select("id, bride_name, groom_name, bride_phone, groom_phone").is("deleted_at", null),
    sb.from("shoot_types").select("id, name"),
  ]);
  if ([ev, bk, cl, st].some((r) => r.error)) return [];
  const B = new Map(bk.data.filter((b) => b.status !== "iptal").map((b) => [b.id, b]));
  const C = new Map(cl.data.map((c) => [c.id, c]));
  const T = new Map(st.data.map((t) => [t.id, t.name]));
  return ev.data.filter((e) => B.has(e.booking_id)).map((e) => {
    const b = B.get(e.booking_id), c = C.get(b.client_id) || {};
    const title = [c.bride_name, c.groom_name].filter(Boolean).join(" & ");
    return { booking_id: b.id, title, kind: T.get(e.shoot_type_id) || "", date: e.event_date, phone: c.bride_phone || c.groom_phone || "",
             label: `${fmtDate(e.event_date)} · ${title} · ${T.get(e.shoot_type_id) || ""} (${b.booking_no || ""})` };
  });
}

async function renderForm(g = null) {
  const opts = g ? [] : await bookingOptions();
  const f = (name, label, el, help) => h("label", { class: "field" }, h("span", {}, label), el, help ? h("small", {}, help) : null);
  const inp = (name, attrs = {}) => { const el = h("input", { name, id: `f-${name}`, ...attrs }); el.value = attrs.value ?? ""; return el; };
  const title = inp("title", { required: true, maxlength: "120", value: g?.title, placeholder: "Elif & Erhan" });
  const kind = inp("kind", { value: g?.shoot_kind, placeholder: "Düğün, Kına, Nişan, Dış çekim", list: "kinds" });
  const date = inp("date", { type: "date", value: g?.event_date || "" });
  const folder = inp("folder", { required: true, value: g ? folderUrl(g.drive_folder_id) : "", placeholder: "https://drive.google.com/drive/folders/..." });
  const max = inp("max", { type: "number", min: "1", value: g?.max_select ?? "", placeholder: "Sınırsız" });
  const expires = inp("expires", { type: "date", value: g?.expires_on || "" });
  const dl = h("input", { type: "checkbox", id: "f-dl", checked: g ? g.allow_download : true });
  const welcome = h("textarea", { id: "f-welcome", rows: "3", maxlength: "600", placeholder: "Sevgili Elif ve Erhan, çekimimizden en sevdiğiniz kareleri seçmenizi bekliyoruz." });
  welcome.value = g?.welcome_text || "";
  let bookingId = g?.booking_id || null;
  const pick = opts.length ? h("select", { id: "f-booking", onchange: (e) => {
    const o = opts[+e.target.value]; if (!o) { bookingId = null; return; }
    bookingId = o.booking_id; title.value = o.title; kind.value = o.kind; date.value = o.date;
  } }, h("option", { value: "" }, "Rezervasyon seçin (isteğe bağlı)"), opts.map((o, i) => h("option", { value: String(i) }, o.label))) : null;
  const save = h("button", { class: "btn primary big", type: "submit", id: "save-gallery" }, g ? "Kaydet" : "Galeriyi oluştur ve Drive'dan yükle");
  const form = h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    const fid = parseFolderId(folder.value);
    if (!fid) return toast("Drive klasör bağlantısı tanınmadı.", "err");
    const row = { title: title.value.trim(), shoot_kind: kind.value.trim(), event_date: date.value || null, drive_folder_id: fid,
                  max_select: max.value ? +max.value : null, expires_on: expires.value || null, allow_download: dl.checked,
                  welcome_text: welcome.value.trim(), booking_id: bookingId };
    let files = null;
    const label = save.textContent;
    save.disabled = true;
    if (!g || g.drive_folder_id !== fid) {
      // Önce klasörü oku: erişilemeyen klasörle galeri açılmasın
      if (!A.settings.drive_api_key) { save.disabled = false; return toast("Önce Ayarlar'dan Drive API anahtarını girin.", "err"); }
      save.textContent = "Drive klasörü okunuyor…";
      try { files = await listFolderTree(fid, A.settings.drive_api_key, (n) => (save.textContent = `Drive okunuyor… ${n} dosya`)); }
      catch (e2) { save.disabled = false; save.textContent = label; return err(e2); }
      if (!files.length && !confirm("Bu klasörde fotoğraf ya da video bulunamadı. Yine de kaydedilsin mi?")) { save.disabled = false; save.textContent = label; return; }
    }
    const q = g ? sb.from("galleries").update({ ...row, version: g.version + 1 }).eq("id", g.id).eq("version", g.version).select().single()
                : sb.from("galleries").insert(row).select().single();
    const { data, error } = await q;
    save.disabled = false; save.textContent = label;
    if (error) return err(error.code === "PGRST116" ? new Error("Galeri başka bir yerde değişmiş, sayfayı yenileyin.") : error);
    await loadAll();
    if (files) await syncDrive(data.id, files);
    renderDetail(data.id);
  } },
    h("h2", {}, g ? "Galeriyi düzenle" : "Yeni galeri"),
    pick ? f("booking", "İncir Ajanda'dan", pick, "Seçince ad, çekim türü ve tarih dolar.") : null,
    f("title", "Çiftin adı", title), f("kind", "Çekim türü", kind), f("date", "Çekim / düğün tarihi", date, "Karşılama ekranında tarih ve geri sayım olarak görünür."),
    f("folder", "Google Drive klasör bağlantısı", folder, "Klasör 'Bağlantıya sahip olan herkes' ile paylaşılmış olmalı. Alt klasörler bölüm olur."),
    f("max", "Paket sınırı (fotoğraf sayısı)", max, "Albüm paketinde kaç kare varsa. Çift fazlasını seçerse uyarı görür."),
    f("welcome", "Karşılama yazısı", welcome),
    f("expires", "Bağlantı bitiş tarihi", expires, "Boş bırakılırsa süresiz."),
    h("label", { class: "check" }, dl, " Çift fotoğrafları indirebilsin"),
    h("datalist", { id: "kinds" }, ["Düğün", "Kına", "Nişan", "Dış çekim", "Söz", "Plato", "Klip"].map((k) => h("option", { value: k }))),
    save);
  app.replaceChildren(topbar(g ? g.title : "Yeni galeri", g ? () => renderDetail(g.id) : renderList), h("main", { class: "admin" }, form));
}

// ── Drive eşitleme ──
async function syncDrive(id, preloaded = null) {
  const g = A.galleries.find((x) => x.id === id);
  if (!preloaded && !A.settings.drive_api_key) { toast("Önce Ayarlar'dan Drive API anahtarını girin.", "err"); return false; }
  const t = h("div", { class: "toast", id: "sync-progress" }, "Drive klasörü okunuyor…");
  (document.getElementById("toasts") || document.body.appendChild(h("div", { id: "toasts" }))).append(t);
  try {
    const files = preloaded || await listFolderTree(g.drive_folder_id, A.settings.drive_api_key, (n) => (t.textContent = `Drive okunuyor… ${n} dosya`));
    const rows = files.map((f) => ({ gallery_id: id, ...f }));
    const { data: old, error: e1 } = await sb.from("gallery_files").select("file_id").eq("gallery_id", id);
    if (e1) throw e1;
    const keep = new Set(rows.map((r) => r.file_id));
    const removed = old.map((o) => o.file_id).filter((x) => !keep.has(x));
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await sb.from("gallery_files").upsert(rows.slice(i, i + 500), { onConflict: "gallery_id,file_id" });
      if (error) throw error;
    }
    for (let i = 0; i < removed.length; i += 200) {
      const { error } = await sb.from("gallery_files").delete().eq("gallery_id", id).in("file_id", removed.slice(i, i + 200));
      if (error) throw error;
    }
    const videos = rows.filter((r) => r.kind === "video").length;
    const cover = g.cover_file_id && keep.has(g.cover_file_id) ? g.cover_file_id : rows.find((r) => r.kind === "foto")?.file_id || null;
    const { error: e2 } = await sb.from("galleries").update({ synced_at: new Date().toISOString(), file_count: rows.length, video_count: videos, cover_file_id: cover }).eq("id", id);
    if (e2) throw e2;
    t.remove();
    const secs = new Set(rows.map((r) => r.section).filter(Boolean)).size;
    toast(`Drive'dan ${rows.length - videos} fotoğraf, ${videos} video alındı${secs ? `, ${secs} bölüm` : ""}${removed.length ? `; ${removed.length} dosya çıkarıldı` : ""}.`);
    await loadAll();
    return true;
  } catch (e) { t.remove(); err(e); return false; }
}

// ── Galeri ayrıntısı ──
async function renderDetail(id) {
  await loadAll().catch(err);
  const g = A.galleries.find((x) => x.id === id);
  if (!g) return renderList();
  const { data: sels, error } = await sb.from("gallery_selections").select("*").eq("gallery_id", id).order("round", { ascending: false });
  if (error) return err(error);
  const unseen = sels.filter((s) => !s.seen_at).map((s) => s.id);
  if (unseen.length) await sb.from("gallery_selections").update({ seen_at: new Date().toISOString() }).in("id", unseen);
  const link = linkOf(g);
  const booking = g.booking_id ? await coupleForBooking(g.booking_id) : null;
  const msg = `Merhaba, ${g.title}${g.shoot_kind ? ` ${g.shoot_kind.toLocaleLowerCase("tr")}` : ""} fotoğraflarınız hazır. Bu bağlantıdan hepsini görebilir, beğendiklerinizi seçip bize gönderebilirsiniz:\n${link}`;
  const status = h("select", { id: "status", onchange: async (e) => {
    const { error } = await sb.from("galleries").update({ status: e.target.value }).eq("id", id);
    if (error) return err(error);
    toast(`Durum: ${STATUS[e.target.value]}`); loadAll();
  } }, Object.entries(STATUS).map(([k, v]) => h("option", { value: k, selected: g.status === k }, v)));

  const selBlocks = sels.map((s, i) => selectionBlock(g, s, sels[i + 1]));
  app.replaceChildren(topbar(g.title, renderList), h("main", { class: "admin" },
    h("section", { class: "card" },
      h("div", { class: "row-between" },
        h("div", {}, h("h2", {}, g.title), h("p", { class: "small" }, [g.shoot_kind, fmtDate(g.event_date), `${g.file_count - g.video_count} fotoğraf`, g.video_count ? `${g.video_count} video` : "", g.max_select ? `paket ${g.max_select}` : ""].filter(Boolean).join(" · "))),
        h("button", { class: "btn ghost sm", id: "edit", onclick: () => renderForm(g) }, "Düzenle")),
      h("label", { class: "field" }, h("span", {}, "Çiftin bağlantısı"),
        h("div", { class: "copy-row" }, h("input", { readonly: true, id: "couple-link", value: link }),
          h("button", { class: "btn ghost sm", onclick: async () => toast((await copyText(link)) ? "Bağlantı kopyalandı" : "Kopyalanamadı") }, "Kopyala"))),
      h("div", { class: "btn-row" },
        h("a", { class: "btn wa", id: "send-wa", href: waLink(booking?.phone || "", msg), target: "_blank", rel: "noopener" }, booking?.phone ? `WhatsApp ile gönder (${booking.name})` : "WhatsApp ile gönder"),
        h("a", { class: "btn ghost", href: link, target: "_blank", rel: "noopener" }, "Çiftin gördüğü gibi aç"),
        h("button", { class: "btn ghost", id: "sync", onclick: async (e) => { e.target.disabled = true; await syncDrive(id); renderDetail(id); } }, "Drive'dan yenile"),
        h("a", { class: "btn ghost", href: folderUrl(g.drive_folder_id), target: "_blank", rel: "noopener" }, "Drive klasörü")),
      h("p", { class: "small" }, g.synced_at ? `Drive'dan son yenileme: ${fmtDateTime(g.synced_at)}. Klasöre fotoğraf eklerseniz "Drive'dan yenile"ye basın.` : "Henüz Drive'dan okunmadı."),
      h("div", { class: "row-between" },
        h("label", { class: "field inline" }, h("span", {}, "Durum"), status),
        h("div", { class: "btn-row" },
          h("button", { class: "btn ghost sm", id: "renew", onclick: async () => {
            if (!confirm("Yeni bağlantı oluşturulsun mu? Eski bağlantı hemen çalışmaz olur, seçimler korunur.")) return;
            const { error } = await sb.rpc("gallery_renew_token", { p_id: id });
            if (error) return err(error);
            toast("Yeni bağlantı oluşturuldu. Çifte yeni bağlantıyı gönderin."); renderDetail(id);
          } }, "Bağlantıyı yenile"),
          h("button", { class: "btn danger sm", id: "trash", onclick: async () => {
            if (!confirm(`${g.title} galerisi çöp kutusuna taşınsın mı? Bağlantı çalışmaz olur. Drive'daki fotoğraflara dokunulmaz.`)) return;
            const { error } = await sb.from("galleries").update({ deleted_at: new Date().toISOString() }).eq("id", id);
            if (error) return err(error);
            toast("Galeri kaldırıldı"); await loadAll(); renderList();
          } }, "Galeriyi kaldır")))),
    h("section", { class: "card" },
      h("h2", {}, "Seçimler"),
      sels.length ? selBlocks : h("p", { class: "small" }, `Henüz gönderilmiş seçim yok. Çiftin şu an ${A.picks[id] || 0} seçili dosyası var.`))));
}

async function coupleForBooking(bookingId) {
  const { data: b } = await sb.from("bookings").select("client_id").eq("id", bookingId).maybeSingle();
  if (!b) return null;
  const { data: c } = await sb.from("clients").select("bride_name, groom_name, bride_phone, groom_phone").eq("id", b.client_id).maybeSingle();
  if (!c) return null;
  return c.bride_phone ? { name: c.bride_name, phone: c.bride_phone } : c.groom_phone ? { name: c.groom_name, phone: c.groom_phone } : null;
}

function selectionBlock(g, s, prev) {
  const items = s.items || [];
  const codes = items.map((x) => codeOf(x.name));
  const prevSet = new Set((prev?.items || []).map((x) => x.file_id));
  const curSet = new Set(items.map((x) => x.file_id));
  const added = prev ? items.filter((x) => !prevSet.has(x.file_id)).map((x) => codeOf(x.name)) : [];
  const removed = prev ? prev.items.filter((x) => !curSet.has(x.file_id)).map((x) => codeOf(x.name)) : [];
  const noted = items.filter((x) => x.note);
  const txt = `${g.title} - ${s.round}. tur seçim (${fmtDateTime(s.submitted_at)})\n${codes.join("\n")}\n` + (noted.length ? `\nNotlar:\n${noted.map((x) => `${codeOf(x.name)}: ${x.note}`).join("\n")}\n` : "");
  const download = () => {
    const a = h("a", { href: URL.createObjectURL(new Blob([txt], { type: "text/plain;charset=utf-8" })), download: `${g.title.replace(/[^\p{L}\p{N}]+/gu, "_")}_secim_${s.round}.txt` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const copyBtn = (label, text, id) => h("button", { class: "btn ghost sm", id, onclick: async () => toast((await copyText(text)) ? `${codes.length} kod kopyalandı` : "Kopyalanamadı") }, label);
  return h("div", { class: "sel", dataset: { round: String(s.round) } },
    h("div", { class: "row-between" },
      h("strong", {}, `${s.round}. tur · ${s.item_count} dosya`),
      h("span", { class: "small" }, `${fmtDateTime(s.submitted_at)}${s.sender_name ? ` · ${s.sender_name}` : ""}`)),
    s.note ? h("p", { class: "sel-note" }, `“${s.note}”`) : null,
    prev ? h("p", { class: "small" }, `Önceki tura göre: ${added.length} eklendi${added.length ? ` (${added.slice(0, 15).join(", ")}${added.length > 15 ? "…" : ""})` : ""}, ${removed.length} çıkarıldı${removed.length ? ` (${removed.slice(0, 15).join(", ")}${removed.length > 15 ? "…" : ""})` : ""}.`) : null,
    h("textarea", { class: "codes", readonly: true, rows: String(Math.min(8, Math.max(3, Math.ceil(codes.length / 6)))) }, codes.join(", ")),
    h("div", { class: "btn-row" },
      copyBtn("Virgülle kopyala", codes.join(", "), `copy-comma-${s.round}`),
      copyBtn("Satır satır kopyala", codes.join("\n"), `copy-lines-${s.round}`),
      copyBtn("Boşlukla kopyala (Lightroom)", codes.join(" "), `copy-space-${s.round}`),
      h("button", { class: "btn ghost sm", id: `txt-${s.round}`, onclick: download }, ".txt indir")),
    noted.length ? h("table", { class: "notes" }, h("tbody", {}, noted.map((x) => h("tr", {}, h("td", {}, codeOf(x.name)), h("td", {}, x.note))))) : null);
}

// ── Ayarlar (yalnız yönetici) ──
function renderSettings() {
  const s = A.settings;
  const key = h("input", { id: "s-key", type: "password", autocomplete: "off", placeholder: s.drive_api_key ? "Kayıtlı (değiştirmek için yenisini yapıştırın)" : "AIza..." });
  const wa = h("input", { id: "s-wa", inputmode: "tel", placeholder: "905xxxxxxxxx" }); wa.value = s.notify_whatsapp || A.company.whatsapp || "";
  const base = h("input", { id: "s-base" }); base.value = s.base_url || "";
  const form = h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    const patch = { notify_whatsapp: wa.value.replace(/\D/g, "").replace(/^0/, "90"), base_url: base.value.trim(), version: (s.version || 1) + 1 };
    if (key.value.trim()) patch.drive_api_key = key.value.trim();
    const { error } = await sb.from("gallery_settings").update(patch).eq("id", 1);
    if (error) return err(error);
    key.value = "";
    await loadAll(); toast("Ayarlar kaydedildi"); renderList();
  } },
    h("h2", {}, "Ayarlar"),
    h("label", { class: "field" }, h("span", {}, "Google Drive API anahtarı"), key, h("small", {}, "Yalnızca klasör listesini okumak için. Çiftler bu anahtarı görmez.")),
    h("label", { class: "field" }, h("span", {}, "Seçimlerin bildirileceği WhatsApp numarası"), wa, h("small", {}, "Çift seçimini gönderince bu numaraya kodlarla mesaj atma düğmesi çıkar.")),
    h("label", { class: "field" }, h("span", {}, "Galeri adresi"), base),
    h("button", { class: "btn primary big", type: "submit", id: "save-settings" }, "Kaydet"));
  app.replaceChildren(topbar("Ayarlar", renderList), h("main", { class: "admin" }, form));
}

start().catch(err);
