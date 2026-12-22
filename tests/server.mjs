// Test sunucusu: Supabase'in kullandığımız kısmını (PostgREST + Auth) yerel PostgreSQL üzerinde taklit eder,
// Google Drive API'yi örnek klasörlerle taklit eder. Yalnızca yerel testler içindir.
import http from "node:http";
import pg from "pg";

const ID = /^[a-z_][a-z0-9_]*$/;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export const makeJwt = (p) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64(p)}.sig`;
const decode = (t) => { try { return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()); } catch { return null; } };

// ── Örnek Drive klasörleri ──
export function driveFixtures() {
  const F = new Map(); // id -> {id,name,mimeType,parent,size,imageMediaMetadata}
  const add = (id, name, mimeType, parent, extra = {}) => F.set(id, { id, name, mimeType, parent, ...extra });
  const folder = "application/vnd.google-apps.folder";
  add("DUGUN_KLASOR_0001", "Ayşe & Mehmet Düğün", folder, null);
  const secs = [["1 Hazırlık", 8, 1391], ["2 Dış Çekim", 10, 1450], ["3 Düğün", 12, 1600]];
  for (const [name, n, start] of secs) {
    const fid = `SEC_${start}`;
    add(fid, name, folder, "DUGUN_KLASOR_0001");
    for (let i = 0; i < n; i++) add(`FOTO_${start + i}`, `IA7A${start + i}.JPG`, "image/jpeg", fid, { size: "12345678", imageMediaMetadata: { width: 6000, height: 4000 } });
  }
  add("SEC_KLIP", "Klipler", folder, "DUGUN_KLASOR_0001");
  add("VIDEO_1", "Ayse_Mehmet_Klip.mp4", "video/mp4", "SEC_KLIP", { size: "900000000", videoMediaMetadata: { width: 1920, height: 1080 } });
  add("VIDEO_2", "Ilk_Dans.mov", "video/quicktime", "SEC_KLIP", { size: "300000000" });
  add("RAW_1", "IA7A1391.CR3", "image/x-canon-cr3", "DUGUN_KLASOR_0001");
  add("PDF_1", "sozlesme.pdf", "application/pdf", "DUGUN_KLASOR_0001");
  add("KINA_KLASOR_0001", "Zeynep & Can Kına", folder, null);
  for (let i = 1; i <= 15; i++) add(`KINA_${i}`, `DSC_${String(i * 7).padStart(4, "0")}.jpg`, "image/jpeg", "KINA_KLASOR_0001", { imageMediaMetadata: { width: 4000, height: 6000, rotation: i === 3 ? 1 : 0 } });
  add("BOS_KLASOR_0001", "Boş", folder, null);
  return F;
}

export async function startServer({ port = 0, db = "galeri_test", staticDir, configJs } = {}) {
  const pool = new pg.Pool({ host: "127.0.0.1", user: "postgres", password: "yerel-test", database: db, max: 4 });
  const drive = driveFixtures();
  const log = [];
  const users = async (where, val) => (await pool.query(`select u.id::text, u.email, coalesce((select json_agg(json_build_object('id', f.id, 'status', f.status, 'factor_type', f.factor_type)) from auth.mfa_factors f where f.user_id = u.id), '[]') factors from auth.users u where ${where} = $1`, [val])).rows[0];
  const session = (u, aal = "aal1") => {
    const now = Math.floor(Date.now() / 1000);
    const access_token = makeJwt({ sub: u.id, email: u.email, role: "authenticated", aud: "authenticated", aal, amr: [{ method: aal === "aal2" ? "totp" : "password", timestamp: now }], exp: now + 3600, session_id: "s1" });
    const user = { id: u.id, email: u.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, factors: u.factors.map((f) => ({ ...f, friendly_name: "app", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" })), created_at: "2026-01-01T00:00:00Z" };
    return { access_token, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: `r-${u.id}-${aal}`, user };
  };

  async function asRole(req, fn) {
    const auth = (req.headers.authorization || "").replace(/^Bearer /, "");
    const claims = decode(auth);
    const c = await pool.connect();
    try {
      await c.query("begin");
      if (claims?.sub && claims.role === "authenticated") {
        await c.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)", [claims.sub, JSON.stringify(claims)]);
        await c.query("set local role authenticated");
      } else {
        await c.query("set local role anon");
      }
      const r = await fn(c);
      await c.query("commit");
      return r;
    } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
  }

  function filters(params, args) {
    const w = [];
    for (const [k, v] of params) {
      if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
      if (!ID.test(k)) throw Object.assign(new Error("bad column"), { status: 400 });
      const m = v.match(/^(eq|neq|gte|lte|gt|lt|is|in)\.(.*)$/s);
      if (!m) throw Object.assign(new Error("bad filter " + v), { status: 400 });
      const [, op, val] = m;
      if (op === "is") { w.push(`${k} is ${val === "null" ? "null" : val === "true" ? "true" : "false"}`); continue; }
      if (op === "in") {
        const items = val.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, ""));
        args.push(items); w.push(`${k}::text = any($${args.length}::text[])`); continue;
      }
      args.push(val);
      const sym = { eq: "=", neq: "<>", gte: ">=", lte: "<=", gt: ">", lt: "<" }[op];
      w.push(op === "eq" || op === "neq" ? `${k}::text ${sym} $${args.length}::text` : `${k} ${sym} $${args.length}`);
    }
    return w.length ? ` where ${w.join(" and ")}` : "";
  }
  const cols = (sel) => (!sel || sel === "*") ? "*" : sel.split(",").map((s) => s.trim()).map((s) => { if (!ID.test(s)) throw Object.assign(new Error("bad select"), { status: 400 }); return s; }).join(", ");
  const order = (o) => !o ? "" : " order by " + o.split(",").map((p) => { const [c, d] = p.split("."); if (!ID.test(c)) throw new Error("bad order"); return `${c} ${d === "desc" ? "desc" : "asc"}`; }).join(", ");

  async function rest(req, url, body) {
    const parts = url.pathname.replace(/^\/rest\/v1\//, "").split("/");
    const p = url.searchParams;
    if (parts[0] === "rpc") {
      const fn = parts[1]; if (!ID.test(fn)) throw new Error("bad fn");
      const args = body || {}; const keys = Object.keys(args); keys.forEach((k) => { if (!ID.test(k)) throw new Error("bad arg"); });
      const sql = `select to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})) as r`;
      return asRole(req, async (c) => (await c.query(sql, keys.map((k) => args[k]))).rows[0].r);
    }
    const table = parts[0]; if (!ID.test(table)) throw new Error("bad table");
    const args = [];
    if (req.method === "GET") {
      const sql = `select coalesce(json_agg(x), '[]') r from (select ${cols(p.get("select"))} from public.${table}${filters(p, args)}${order(p.get("order"))}${p.get("limit") ? ` limit ${+p.get("limit")}` : ""}) x`;
      return asRole(req, async (c) => (await c.query(sql, args)).rows[0].r);
    }
    if (req.method === "POST") {
      const rows = Array.isArray(body) ? body : [body];
      const keys = Object.keys(rows[0]); keys.forEach((k) => { if (!ID.test(k)) throw new Error("bad key"); });
      args.push(JSON.stringify(rows));
      let sql = `insert into public.${table} (${keys.join(", ")}) select ${keys.join(", ")} from jsonb_populate_recordset(null::public.${table}, $1::jsonb)`;
      if ((req.headers.prefer || "").includes("merge-duplicates")) {
        const oc = (p.get("on_conflict") || "").split(",").filter(Boolean); oc.forEach((k) => { if (!ID.test(k)) throw new Error("bad conflict"); });
        const upd = keys.filter((k) => !oc.includes(k));
        sql += ` on conflict (${oc.join(", ")}) do update set ${upd.map((k) => `${k} = excluded.${k}`).join(", ")}`;
      }
      sql = `with ins as (${sql} returning *) select coalesce(json_agg(x), '[]') r from (select ${cols(p.get("select"))} from ins) x`;
      return asRole(req, async (c) => (await c.query(sql, args)).rows[0].r);
    }
    if (req.method === "PATCH") {
      const keys = Object.keys(body); keys.forEach((k) => { if (!ID.test(k)) throw new Error("bad key"); });
      args.push(JSON.stringify(body));
      const w = filters(p, args);
      const sql = `with up as (update public.${table} set (${keys.join(", ")}) = (select ${keys.join(", ")} from jsonb_populate_record(null::public.${table}, $1::jsonb))${w} returning *) select coalesce(json_agg(x), '[]') r from (select ${cols(p.get("select"))} from up) x`;
      return asRole(req, async (c) => (await c.query(sql, args)).rows[0].r);
    }
    if (req.method === "DELETE") {
      const sql = `with d as (delete from public.${table}${filters(p, args)} returning *) select coalesce(json_agg(x), '[]') r from (select * from d) x`;
      return asRole(req, async (c) => (await c.query(sql, args)).rows[0].r);
    }
    throw Object.assign(new Error("method"), { status: 405 });
  }

  async function authApi(req, url, body) {
    const path = url.pathname.replace(/^\/auth\/v1/, "");
    const tok = (req.headers.authorization || "").replace(/^Bearer /, "");
    if (path === "/token" && url.searchParams.get("grant_type") === "password") {
      const u = await users("u.email", body.email);
      if (!u || body.password !== "test-parola-123") return [400, { error: "invalid_grant", error_description: "Invalid login credentials", code: "invalid_credentials", msg: "Invalid login credentials" }];
      return [200, session(u)];
    }
    if (path === "/token" && url.searchParams.get("grant_type") === "refresh_token") {
      const [, id, aal] = (body.refresh_token || "").split("-").length >= 3 ? body.refresh_token.match(/^r-(.+)-(aal\d)$/) : [];
      const u = id && (await users("u.id::text", id)); if (!u) return [400, { msg: "bad refresh" }];
      return [200, session(u, aal)];
    }
    const claims = decode(tok);
    if (path === "/user") { const u = claims && (await users("u.id::text", claims.sub)); return u ? [200, session(u, claims.aal).user] : [401, { msg: "no user" }]; }
    if (path === "/logout") return [204, null];
    let m = path.match(/^\/factors\/([^/]+)\/challenge$/);
    if (m) return [200, { id: "challenge-1", type: "totp", expires_at: Math.floor(Date.now() / 1000) + 300 }];
    m = path.match(/^\/factors\/([^/]+)\/verify$/);
    if (m) { if (body.code !== "123456") return [422, { code: "mfa_verification_failed", msg: "Invalid TOTP code entered" }]; const u = await users("u.id::text", claims.sub); return [200, session(u, "aal2")]; }
    return [404, { msg: "not found " + path }];
  }

  function driveApi(url) {
    const p = url.searchParams;
    if (p.get("key") !== "AIzaTEST-anahtar") return [403, { error: { code: 403, message: "API key not valid. Please pass a valid API key." } }];
    const m = (p.get("q") || "").match(/^'([^']+)' in parents and trashed = false$/);
    if (!m) return [400, { error: { message: "bad q" } }];
    if (!drive.has(m[1])) return [404, { error: { code: 404, message: "File not found: " + m[1] } }];
    const kids = [...drive.values()].filter((f) => f.parent === m[1]).map(({ parent, ...f }) => f);
    const size = 7; // sayfalamayı da sınamak için küçük sayfa
    const start = +(p.get("pageToken") || 0);
    const page = kids.slice(start, start + size);
    return [200, { files: page, ...(start + size < kids.length ? { nextPageToken: String(start + size) } : {}) }];
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS", "access-control-expose-headers": "*" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    let raw = ""; for await (const ch of req) raw += ch;
    const body = raw ? JSON.parse(raw) : null;
    const send = (st, obj, extra = {}) => { res.writeHead(st, { "content-type": "application/json", ...cors, ...extra }); res.end(obj == null ? "" : JSON.stringify(obj)); };
    log.push(`${req.method} ${url.pathname}${url.search}`);
    try {
      if (url.pathname.startsWith("/rest/v1/")) {
        let data = await rest(req, url, body);
        if ((req.headers.accept || "").includes("vnd.pgrst.object") && Array.isArray(data)) {
          if (data.length !== 1) return send(406, { code: "PGRST116", details: `The result contains ${data.length} rows`, hint: null, message: "JSON object requested, multiple (or no) rows returned" });
          data = data[0];
        }
        if (req.method !== "GET" && !(req.headers.prefer || "").includes("return=representation") && url.pathname.indexOf("/rpc/") < 0) return send(201, null);
        return send(200, data);
      }
      if (url.pathname.startsWith("/auth/v1/")) { const [st, obj] = await authApi(req, url, body || {}); return send(st, obj); }
      if (url.pathname.startsWith("/drive/v3/files")) { const [st, obj] = driveApi(url); return send(st, obj); }
      if (url.pathname.startsWith("/thumb/") || url.pathname.startsWith("/dl/") || url.pathname.startsWith("/preview/")) { res.writeHead(200, { "content-type": "image/svg+xml", ...cors }); return res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#c9c2b0"/><text x="20" y="100">${decodeURIComponent(url.pathname.split("/")[2])}</text></svg>`); }
      if (url.pathname === "/config.js" && configJs) { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(configJs()); }
      if (staticDir) {
        const fs = await import("node:fs"); const path = await import("node:path");
        let f = path.join(staticDir, decodeURIComponent(url.pathname));
        if (f.endsWith("/")) f += "index.html";
        if (fs.existsSync(f) && fs.statSync(f).isFile()) {
          const type = f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : f.endsWith(".html") ? "text/html; charset=utf-8" : "application/octet-stream";
          res.writeHead(200, { "content-type": type }); return res.end(fs.readFileSync(f));
        }
      }
      send(404, { message: "not found" });
    } catch (e) {
      const st = e.status || (e.code === "42501" ? (req.headers.authorization ? 403 : 401) : e.code === "P0002" ? 404 : 400);
      send(st, { code: e.code || "", message: e.message, details: e.detail || null, hint: e.hint || null });
    }
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, log, pool, close: async () => { server.close(); await pool.end(); } };
}

if (process.argv[1] && process.argv[1].endsWith("server.mjs")) {
  const s = await startServer({ port: +(process.env.PORT || 8790), staticDir: new URL("../dist", import.meta.url).pathname,
    configJs: () => `window.GALERI_CONFIG={supabaseUrl:location.origin,supabaseKey:"anon-test",driveApiBase:location.origin+"/drive/v3",thumbBase:location.origin+"/thumb",downloadBase:location.origin+"/dl",previewBase:location.origin+"/preview"};` });
  console.log("test sunucusu", s.base);
}
