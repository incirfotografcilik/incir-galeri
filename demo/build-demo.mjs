import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
rmSync("demo-dist", { recursive: true, force: true });
mkdirSync("demo-dist/assets", { recursive: true });
await build({ entryPoints: { gallery: "src/gallery.js" }, bundle: true, minify: true, format: "esm", target: ["es2020", "safari15"], outdir: "demo-dist/assets",
  alias: { "@supabase/supabase-js": "./demo/demo-supabase.js" } });
cpSync("src/styles.css", "demo-dist/assets/styles.css");
cpSync("demo/ornek", "demo-dist/ornek", { recursive: true });
writeFileSync("demo-dist/index.html", `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>İncir Galeri örnek</title>
<meta name="claude:search" content="Bir düğün fotoğrafçısının çiftlere gönderdiği fotoğraf seçim galerisinin örneği. Karşılama ekranı ve geri sayımdan sonra fotoğraflar bölüm bölüm ızgarada görünür; kalbe dokunarak seçim yapılır, not eklenir ve seçim gönderilir. Görseller yapay örnektir.">
<link rel="stylesheet" href="./assets/styles.css"></head>
<body><div id="app"></div>
<script>window.GALERI_CONFIG={supabaseUrl:"https://ornek.invalid",supabaseKey:"x",thumbBase:"./ornek",downloadBase:"./ornek",previewBase:"./ornek",demoToken:"ornek-galeri-incir-2027"};</script>
<script type="module" src="./assets/gallery.js"></script></body></html>`);
console.log("demo hazır");
