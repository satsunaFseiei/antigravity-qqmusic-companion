import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const distDir = path.join(root, "dist");

await fs.mkdir(distDir, { recursive: true });

// 1. Copy server.mjs into dist/ (relative ../tools/lib/* paths stay valid)
await fs.copyFile(path.join(root, "src", "server.mjs"), path.join(distDir, "server.mjs"));

// 2. Bundle browser UI with @modelcontextprotocol/ext-apps into one self-contained HTML file
const uiBuild = await esbuild.build({
  entryPoints: [path.join(root, "src", "ui-app.ts")],
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  write: false,
  logLevel: "info",
});

const jsBundle = uiBuild.outputFiles[0].text;
const template = await fs.readFile(path.join(root, "src", "app.template.html"), "utf-8");
const finalHtml = template.replace(
  "<!-- INLINE_BUNDLE_JS -->",
  () => `<script>${jsBundle.replace(/<\/script/gi, "<\\/script")}</script>`,
);

const outHtml = path.join(distDir, "app.html");
await fs.writeFile(outHtml, finalHtml, "utf-8");

const stat = await fs.stat(outHtml);
console.log(`Built dist/server.mjs + dist/app.html (${(stat.size / 1024).toFixed(1)} KB)`);
if (stat.size > 10 * 1024 * 1024) {
  throw new Error(`dist/app.html exceeds 10 MiB MCP App limit (${stat.size} bytes)`);
}
