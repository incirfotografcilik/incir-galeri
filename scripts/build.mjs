// dist/ klasörüne yayınlanacak statik siteyi üretir
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/assets", { recursive: true });
mkdirSync("dist/yonetim", { recursive: true });
await build({ entryPoints: { gallery: "src/gallery.js", admin: "src/admin.js" }, bundle: true, minify: true, format: "esm",
  target: ["es2020", "safari15"], outdir: "dist/assets", splitting: true, chunkNames: "chunk-[hash]", legalComments: "none" });
cpSync("src/styles.css", "dist/assets/styles.css");
cpSync("index.html", "dist/index.html");
cpSync("yonetim/index.html", "dist/yonetim/index.html");
cpSync(process.env.GALERI_CONFIG_FILE || "public/config.js", "dist/config.js");
writeFileSync("dist/.nojekyll", "");
if (process.env.CNAME) writeFileSync("dist/CNAME", process.env.CNAME + "\n");
writeFileSync("dist/robots.txt", "User-agent: *\nDisallow: /\n");
if (process.env.TEST_BUNDLE) {
  // jsdom ile test için klasik (modül olmayan) paket
  await build({ entryPoints: { gallery: "src/gallery.js", admin: "src/admin.js" }, bundle: true, format: "iife", target: ["es2020"], outdir: "dist-test" });
}
console.log("dist hazır");
