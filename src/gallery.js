import { createClient } from "@supabase/supabase-js";
import { CFG } from "./config.js";
import { thumbUrl, downloadUrl, previewUrl, folderUrl, codeOf } from "./drive.js";
import { $, h, toast, fmtDate, daysUntil, waLink, ICON } from "./util.js";

const sb = createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
const token = decodeURIComponent((location.hash || "").replace(/^#\/?/, "").split(/[/?&]/)[0]) || CFG.demoToken || "";
// Gizli sekme veya kısıtlı tarayıcıda depolama hata verebilir; seçim zaten sunucuda tutulur
const store = {
  get: (k, ses) => { try { return (ses ? sessionStorage : localStorage).getItem(k); } catch { return null; } },
  set: (k, v, ses) => { try { (ses ? sessionStorage : localStorage).setItem(k, v); } catch {} },
};
const app = $("#app");

const S = {
  g: null,            // galeri bilgisi
  files: [],
  byId: new Map(),
  picks: new Map(),   // file_id -> note
  filter: "Tümü",
  view: [],           // ekrandaki dosyalar (filtreli)
  lbIndex: -1,
  pending: new Set(),
};

const rpcError = (e) => {
  const m = e?.message || "";
  if (m.includes("galeri_yok")) return "Bu bağlantı geçerli değil ya da süresi doldu. Lütfen İncir Fotoğrafçılık ile iletişime geçin.";
  if (m.includes("secim_kapali")) return "Seçiminiz tamamlandı; artık değiştirilemiyor.";
  if (m.includes("secim_bos")) return "Göndermeden önce en az bir fotoğraf seçin.";
  return "Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin.";
};

async function load() {
  if (!token || token.length < 16) return fatal("Bağlantı eksik görünüyor. Size gönderilen WhatsApp bağlantısını yeniden açın.");
  app.replaceChildren(h("div", { class: "loading" }, h("div", { class: "spinner" }), "Fotoğraflarınız hazırlanıyor…"));
  const { data, error } = await sb.rpc("gallery_open", { p_token: token });
  if (error) return fatal(rpcError(error));
  S.g = data;
  S.files = data.files || [];
  S.files.forEach((f, i) => { f.i = i; S.byId.set(f.id, f); });
  S.picks = new Map((data.picks || []).map((p) => [p.id, p.note || ""]));
  document.title = `${data.title} · ${data.studio?.name || "İncir Fotoğrafçılık"}`;
  store.get(`entered:${token}`, true) ? renderGallery() : renderWelcome();
}

function fatal(msg) {
  app.replaceChildren(h("div", { class: "fatal" }, h("div", { class: "wordmark" }, "İncir Fotoğrafçılık"), h("p", {}, msg)));
}

function brand(small = false) {
  const st = S.g.studio || {};
  return st.logo_url
    ? h("img", { class: small ? "logo sm" : "logo", src: st.logo_url, alt: st.name || "İncir Fotoğrafçılık" })
    : h("div", { class: small ? "wordmark sm" : "wordmark" }, st.name || "İncir Fotoğrafçılık");
}

function counts() {
  const v = S.files.filter((f) => f.kind === "video").length;
  return { foto: S.files.length - v, video: v };
}

function renderWelcome() {
  const g = S.g;
  const coverId = g.cover_file_id && S.byId.has(g.cover_file_id) ? g.cover_file_id : S.files.find((f) => f.kind === "foto")?.id;
  const d = daysUntil(g.event_date);
  const c = counts();
  const countdown = d != null && d > 0
    ? h("div", { class: "countdown" }, h("span", { class: "num" }, String(d)), h("span", {}, "gün kaldı"))
    : d === 0 ? h("div", { class: "countdown today" }, "Bugün sizin gününüz") : null;
  app.replaceChildren(h("section", { class: "welcome" },
    coverId ? h("img", { class: "cover", src: thumbUrl(coverId, 1600), alt: "", fetchpriority: "high" }) : null,
    h("div", { class: "shade" }),
    h("div", { class: "welcome-inner" },
      brand(),
      h("h1", {}, g.title),
      h("p", { class: "meta" }, [g.shoot_kind, fmtDate(g.event_date)].filter(Boolean).join(" · ")),
      countdown,
      g.welcome_text ? h("p", { class: "welcome-text" }, g.welcome_text) : null,
      h("button", { class: "btn primary big", id: "enter", onclick: () => { store.set(`entered:${token}`, "1", true); renderGallery(); } },
        "Fotoğraflarınızı görün"),
      h("p", { class: "small" }, [c.foto ? `${c.foto} fotoğraf` : "", c.video ? `${c.video} video` : ""].filter(Boolean).join(" · ") || "Fotoğraflar yakında eklenecek"),
    )));
}

function sections() {
  const list = [...new Set(S.files.map((f) => f.section).filter(Boolean))];
  return ["Tümü", ...list, "Seçtiklerim"];
}

function canPick() { return S.g.status === "acik"; }

function renderGallery() {
  const g = S.g;
  const c = counts();
  const header = h("header", { class: "top" },
    h("div", { class: "top-row" }, brand(true),
      h("div", { class: "top-title" }, h("strong", {}, g.title), h("span", {}, [g.shoot_kind, fmtDate(g.event_date)].filter(Boolean).join(" · "))),
      g.allow_download ? h("button", { class: "btn ghost", id: "dl-menu", onclick: openDownloadSheet }, h("span", { class: "ic", html: ICON.down }), "İndir") : null),
    h("nav", { class: "chips", id: "chips" }));
  const banner = !canPick()
    ? h("div", { class: "banner" }, "Seçiminiz tamamlandı. Fotoğraflarınıza bakabilir", g.allow_download ? " ve indirebilirsiniz." : ".")
    : h("div", { class: "hint" }, "Beğendiğiniz fotoğrafın üzerindeki kalbe dokunun. Seçiminiz otomatik kaydedilir; gelin ve damat aynı bağlantıdan birlikte seçebilir.");
  const grid = h("main", { class: "grid", id: "grid" });
  const bar = h("footer", { class: "bar", id: "bar" });
  app.replaceChildren(header, banner, grid, bar);
  renderChips(); renderGrid(); renderBar();
  if (!c.foto && !c.video) grid.append(h("p", { class: "empty" }, "Fotoğraflarınız henüz yüklenmedi."));
}

function renderChips() {
  const nav = $("#chips");
  nav.replaceChildren(...sections().map((s) => h("button", {
    class: `chip ${S.filter === s ? "on" : ""}`, onclick: () => { S.filter = s; renderChips(); renderGrid(); window.scrollTo({ top: 0 }); },
  }, s === "Seçtiklerim" ? `Seçtiklerim (${S.picks.size})` : s)));
}

function currentView() {
  if (S.filter === "Tümü") return S.files;
  if (S.filter === "Seçtiklerim") return S.files.filter((f) => S.picks.has(f.id));
  return S.files.filter((f) => f.section === S.filter);
}

let io;
function renderGrid() {
  const grid = $("#grid");
  S.view = currentView();
  io?.disconnect();
  io = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) { const img = e.target; img.src = img.dataset.src; io.unobserve(img); }
  }, { rootMargin: "600px 0px" });
  const frag = document.createDocumentFragment();
  let lastSection = null;
  S.view.forEach((f, vi) => {
    if (S.filter === "Tümü" && f.section && f.section !== lastSection) {
      frag.append(h("h2", { class: "section-title" }, f.section));
    }
    lastSection = f.section;
    const img = h("img", { alt: codeOf(f.name), "data-src": thumbUrl(f.id, 480), loading: "lazy", decoding: "async" });
    img.addEventListener("error", () => img.closest(".tile")?.classList.add("broken"), { once: true });
    io.observe(img);
    const tile = h("div", { class: `tile ${S.picks.has(f.id) ? "picked" : ""} ${f.kind}`, dataset: { id: f.id } },
      h("button", { class: "open", "aria-label": `${codeOf(f.name)} büyüt`, onclick: () => openLightbox(vi) }, img),
      f.kind === "video" ? h("span", { class: "badge-play", html: ICON.play }) : null,
      S.picks.get(f.id) ? h("span", { class: "badge-note", html: ICON.note, title: "Not var" }) : null,
      canPick() || S.picks.has(f.id)
        ? h("button", { class: "heart", "aria-pressed": S.picks.has(f.id) ? "true" : "false", "aria-label": "Seç", disabled: !canPick(),
            html: ICON.heart, onclick: (ev) => { ev.stopPropagation(); togglePick(f.id); } })
        : null);
    frag.append(tile);
  });
  if (!S.view.length && S.filter === "Seçtiklerim") frag.append(h("p", { class: "empty" }, "Henüz fotoğraf seçmediniz. Kalbe dokunarak seçebilirsiniz."));
  grid.replaceChildren(frag);
}

function refreshTile(id) {
  const tile = document.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
  if (!tile) return;
  const on = S.picks.has(id);
  tile.classList.toggle("picked", on);
  tile.querySelector(".heart")?.setAttribute("aria-pressed", on ? "true" : "false");
  tile.querySelector(".badge-note")?.remove();
  if (S.picks.get(id)) tile.append(h("span", { class: "badge-note", html: ICON.note }));
}

async function togglePick(id, forceOn, note) {
  if (!canPick()) return;
  if (S.pending.has(id)) return;
  const was = S.picks.has(id);
  const prevNote = S.picks.get(id) || "";
  const on = forceOn ?? !was;
  const newNote = on ? (note ?? prevNote) : "";
  on ? S.picks.set(id, newNote) : S.picks.delete(id);
  refreshTile(id); renderBar(); updateLightboxHeart();
  if (S.filter === "Seçtiklerim") renderChips(); else $("#chips") && renderChips();
  S.pending.add(id);
  const { error } = await sb.rpc("gallery_pick", { p_token: token, p_file_id: id, p_on: on, p_note: newNote });
  S.pending.delete(id);
  if (error) {
    was ? S.picks.set(id, prevNote) : S.picks.delete(id);
    refreshTile(id); renderBar(); renderChips(); updateLightboxHeart();
    toast(rpcError(error), "err");
    if (String(error.message).includes("secim_kapali")) { S.g.status = "kilitli"; renderGallery(); }
  }
}

function renderBar() {
  const bar = $("#bar");
  if (!bar) return;
  const n = S.picks.size;
  const max = S.g.max_select;
  const over = max && n > max ? n - max : 0;
  const label = max ? `${n} / ${max} seçildi` : `${n} seçildi`;
  bar.replaceChildren(
    h("div", { class: "bar-count" }, h("strong", { class: over ? "over" : "" }, label),
      over ? h("span", { class: "over" }, `Paketinizden ${over} fazla`) : max ? h("span", {}, `Paketiniz ${max} fotoğraf`) : h("span", {}, S.g.last_round ? `Son gönderim: ${S.g.last_round}. tur` : n ? "Seçiminiz otomatik kaydedildi" : "Kalbe dokunarak seçin")),
    canPick()
      ? h("button", { class: "btn primary", id: "send", disabled: n === 0, onclick: openSubmitSheet }, S.g.last_round ? "Tekrar gönder" : "Seçimi gönder")
      : h("button", { class: "btn ghost", onclick: () => { S.filter = "Seçtiklerim"; renderChips(); renderGrid(); } }, "Seçtiklerim"));
}

// ── Büyük görünüm ──
function openLightbox(vi) {
  S.lbIndex = vi;
  const lb = h("div", { class: "lightbox", id: "lb", role: "dialog", "aria-modal": "true" },
    h("button", { class: "lb-close", "aria-label": "Kapat", html: ICON.close, onclick: closeLightbox }),
    h("button", { class: "lb-nav prev", "aria-label": "Önceki", html: ICON.left, onclick: () => stepLightbox(-1) }),
    h("button", { class: "lb-nav next", "aria-label": "Sonraki", html: ICON.right, onclick: () => stepLightbox(1) }),
    h("div", { class: "lb-stage", id: "lb-stage" }),
    h("div", { class: "lb-panel", id: "lb-panel" }));
  document.body.append(lb);
  document.body.classList.add("noscroll");
  // kaydırma ile geçiş
  let x0 = null, y0 = null;
  lb.addEventListener("touchstart", (e) => { if (e.target.closest(".lb-panel")) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  lb.addEventListener("touchend", (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) stepLightbox(dx < 0 ? 1 : -1);
    x0 = null;
  });
  history.pushState({ lb: 1 }, "");
  drawLightbox();
}
function closeLightbox(fromPop) {
  const lb = $("#lb");
  if (!lb) return;
  lb.remove(); document.body.classList.remove("noscroll");
  S.lbIndex = -1;
  if (fromPop !== true && history.state?.lb) history.back();
}
function stepLightbox(d) {
  const n = S.view.length;
  if (!n) return;
  S.lbIndex = (S.lbIndex + d + n) % n;
  drawLightbox();
}
function drawLightbox() {
  const f = S.view[S.lbIndex];
  if (!f) return closeLightbox();
  const stage = $("#lb-stage");
  const big = Math.min(2048, Math.round(Math.max(window.innerWidth, window.innerHeight) * (window.devicePixelRatio || 1)));
  if (f.kind === "video") {
    stage.replaceChildren(h("iframe", { src: previewUrl(f.id), allow: "autoplay; fullscreen", allowfullscreen: true, title: codeOf(f.name) }));
  } else {
    const img = h("img", { src: thumbUrl(f.id, 800), alt: codeOf(f.name) });
    const hi = new Image(); hi.onload = () => { if (S.view[S.lbIndex] === f) img.src = hi.src; }; hi.src = thumbUrl(f.id, big);
    stage.replaceChildren(img);
    // komşuları önceden yükle
    [1, -1].forEach((d) => { const nf = S.view[(S.lbIndex + d + S.view.length) % S.view.length]; if (nf?.kind === "foto") new Image().src = thumbUrl(nf.id, 800); });
  }
  const panel = $("#lb-panel");
  const on = S.picks.has(f.id);
  const noteBox = h("textarea", { id: "lb-note", rows: "2", maxlength: "500", placeholder: "Bu fotoğrafla ilgili notunuz (isteğe bağlı)", disabled: !canPick() });
  noteBox.value = S.picks.get(f.id) || "";
  noteBox.addEventListener("change", () => {
    const v = noteBox.value.trim();
    if (v || S.picks.has(f.id)) togglePick(f.id, true, v);
  });
  panel.replaceChildren(
    h("div", { class: "lb-row" },
      h("span", { class: "code" }, `${S.lbIndex + 1} / ${S.view.length} · ${codeOf(f.name)}`),
      S.g.allow_download ? h("a", { class: "btn ghost sm", href: downloadUrl(f.id), target: "_blank", rel: "noopener", download: f.name }, h("span", { class: "ic", html: ICON.down }), "İndir") : null,
      h("button", { class: `btn ${on ? "picked" : "primary"} sm`, id: "lb-heart", disabled: !canPick(), onclick: () => togglePick(f.id) },
        h("span", { class: "ic", html: ICON.heart }), on ? "Seçildi" : "Seç")),
    canPick() || noteBox.value ? noteBox : null);
}
function updateLightboxHeart() {
  const f = S.view[S.lbIndex];
  const btn = $("#lb-heart");
  if (!f || !btn) return;
  const on = S.picks.has(f.id);
  btn.className = `btn ${on ? "picked" : "primary"} sm`;
  btn.lastChild.textContent = on ? "Seçildi" : "Seç";
}
window.addEventListener("popstate", () => { if ($("#lb")) closeLightbox(true); });
document.addEventListener("keydown", (e) => {
  if (!$("#lb") || e.target.tagName === "TEXTAREA") return;
  if (e.key === "Escape") closeLightbox();
  if (e.key === "ArrowRight") stepLightbox(1);
  if (e.key === "ArrowLeft") stepLightbox(-1);
  if (e.key === " ") { e.preventDefault(); togglePick(S.view[S.lbIndex].id); }
});

// ── Alt pencereler ──
function sheet(title, ...body) {
  const close = () => wrap.remove();
  const wrap = h("div", { class: "sheet-wrap", onclick: (e) => e.target === wrap && close() },
    h("div", { class: "sheet", role: "dialog", "aria-modal": "true" },
      h("div", { class: "sheet-head" }, h("h3", {}, title), h("button", { class: "icon-btn", "aria-label": "Kapat", html: ICON.close, onclick: close })),
      ...body));
  document.body.append(wrap);
  return { wrap, close };
}

function selectionMessage(round) {
  const items = S.files.filter((f) => S.picks.has(f.id));
  const codes = items.map((f) => codeOf(f.name));
  const noted = items.filter((f) => S.picks.get(f.id));
  let msg = `Merhaba, ${S.g.title} galerisinden seçimimizi gönderdik (${round ? `${round}. tur, ` : ""}${codes.length} dosya).\n\nKodlar:\n${codes.slice(0, 600).join(", ")}`;
  if (codes.length > 600) msg += `\n(+${codes.length - 600} kod panelde)`;
  if (noted.length) msg += `\n\nNotlar:\n${noted.slice(0, 40).map((f) => `${codeOf(f.name)}: ${S.picks.get(f.id)}`).join("\n")}`;
  return msg;
}

async function openSubmitSheet() {
  await refreshPicks(true);
  if (!canPick()) return;
  const n = S.picks.size;
  if (!n) return toast("Göndermeden önce en az bir fotoğraf seçin.", "err");
  const max = S.g.max_select;
  const name = h("input", { id: "sender", maxlength: "80", placeholder: "Adınız (isteğe bağlı)", autocomplete: "name" });
  name.value = store.get("galeri:name") || "";
  const note = h("textarea", { id: "sender-note", rows: "3", maxlength: "1000", placeholder: "Eklemek istediğiniz bir not var mı? (isteğe bağlı)" });
  const btn = h("button", { class: "btn primary big", id: "confirm-send" }, `${n} dosyayı gönder`);
  const { close, wrap } = sheet("Seçimi gönder",
    h("p", {}, `${n} dosya seçtiniz.`, max && n > max ? h("strong", { class: "over" }, ` Paketiniz ${max} fotoğraf; ${n - max} fazlası ek ücrete tabi olabilir.`) : null),
    h("p", { class: "small" }, "Göndermeden önce seçtiklerinize ", h("a", { href: "#", onclick: (e) => { e.preventDefault(); close(); S.filter = "Seçtiklerim"; renderChips(); renderGrid(); } }, "bir kez daha bakabilirsiniz"), ". Gönderdikten sonra da değişiklik yapıp tekrar gönderebilirsiniz."),
    name, note, btn);
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = "Gönderiliyor…";
    store.set("galeri:name", name.value.trim());
    const { data, error } = await sb.rpc("gallery_submit", { p_token: token, p_name: name.value.trim(), p_note: note.value.trim() });
    if (error) { btn.disabled = false; btn.textContent = `${n} dosyayı gönder`; return toast(rpcError(error), "err"); }
    await refreshPicks(true);
    S.g.last_round = data.round; S.g.last_submitted_at = new Date().toISOString();
    renderBar();
    const wa = S.g.notify_whatsapp ? waLink(S.g.notify_whatsapp, selectionMessage(data.round)) : null;
    wrap.querySelector(".sheet").replaceChildren(
      h("div", { class: "done" },
        h("div", { class: "done-ic", html: ICON.heart }),
        h("h3", {}, "Seçiminiz bize ulaştı"),
        h("p", {}, `${data.count} dosya, ${data.round}. tur olarak kaydedildi. Teşekkür ederiz.`),
        wa ? h("a", { class: "btn wa big", id: "wa-notify", href: wa, target: "_blank", rel: "noopener" }, "WhatsApp'tan da haber verin") : null,
        h("button", { class: "btn ghost", onclick: close }, "Galeriye dön")));
  };
}

function openDownloadSheet() {
  const fid = S.g.drive_folder_id;
  sheet("İndir ve yedekle",
    h("div", { class: "opt" },
      h("h4", {}, "Bir fotoğrafı indirmek"),
      h("p", {}, "Fotoğrafa dokunup büyütün, altındaki İndir düğmesine basın. Dosya orijinal kalitesiyle iner.")),
    fid ? h("div", { class: "opt" },
      h("h4", {}, "Hepsini birden indirmek"),
      h("p", {}, "Google Drive klasörünüz açılır. Bilgisayarda sağ üstteki indirme simgesine basınca bütün fotoğraflar tek dosya (ZIP) halinde iner. Telefonda Drive uygulamasında fotoğrafları seçip İndir'e dokunabilirsiniz."),
      h("a", { class: "btn primary", id: "open-drive", href: folderUrl(fid), target: "_blank", rel: "noopener" }, "Drive klasörünü aç")) : null,
    h("div", { class: "opt" },
      h("h4", {}, "Kendi hesabınıza yedeklemek"),
      h("p", {}, "Fotoğrafları indirdikten sonra kendi Google Drive'ınıza veya Google Fotoğraflar'a yükleyin. Böylece bu bağlantının süresi dolsa bile fotoğraflarınız sizde kalır.")));
}

// Gelin ve damat farklı telefonlardan seçerken listeyi tazele (sekmeye dönünce, göndermeden önce ve 20 saniyede bir)
async function refreshPicks(force = false) {
  if (!S.g || (!force && ($("#lb") || S.pending.size || document.querySelector(".sheet-wrap")))) return false;
  const { data, error } = await sb.rpc("gallery_picks", { p_token: token });
  if (error || !data) return false;
  const next = new Map((data.picks || []).map((p) => [p.id, p.note || ""]));
  const changed = next.size !== S.picks.size || [...next].some(([k, v]) => S.picks.get(k) !== v);
  const statusChanged = data.status !== S.g.status;
  S.g.status = data.status; S.g.last_round = data.last_round;
  S.picks = next;
  if ($("#grid")) statusChanged ? renderGallery() : changed ? (renderChips(), renderGrid(), renderBar()) : renderBar();
  return true;
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshPicks(); });
setInterval(() => { if (document.visibilityState === "visible") refreshPicks(); }, 20000);
window.addEventListener("hashchange", () => location.reload());

load();
