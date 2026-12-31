// 零外部依赖构建与部署脚本：将 src/*.js 打包为 Obsidian 单一 CommonJS main.js 并同步至知识库插件目录
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, "dist");
const VAULT_PLUGIN_DIR = process.env.STUDY_HUB_DEPLOY_DIR || "";

const MODULE_ORDER = [
  "src/icons.js",
  "src/core.js",
  "src/store.js",
  "src/domPatch.js",
  "src/views/shared.js",
  "src/views/CommandCenter.js",
  "src/views/KaoyanHub.js",
  "src/views/ReviewDeck.js",
  "src/views/HomeworkBoard.js",
  "src/views/OpportunityExplorer.js",
  "src/views/ProfileStudio.js",
  "src/main.js",
];

// Wrap each module in a clean lightweight CJS-like module registry so local helpers never collide!
function bundleWithRegistry() {
  const chunks = [
    `"use strict";`,
    `const __obsidian = require("obsidian");`,
    `const __modules = {};`,
    `function __require(id) {`,
    `  if (id === "obsidian") return __obsidian;`,
    `  const mod = __modules[id];`,
    `  if (!mod) throw new Error("[study-hub] missing module: " + id);`,
    `  if (!mod.loaded) { mod.loaded = true; mod.fn(mod.exports, __require); }`,
    `  return mod.exports;`,
    `}`,
  ];

  for (const rel of MODULE_ORDER) {
    const abs = path.join(__dirname, rel);
    const raw = fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n");
    const modId = "./" + rel.replace(/^src\//, "");
    const dirOfMod = path.posix.dirname(modId);

    const resolveRel = (spec) => {
      if (spec === "obsidian") return "obsidian";
      const joined = path.posix.normalize(path.posix.join(dirOfMod, spec));
      return joined.startsWith("./") ? joined : "./" + joined;
    };

    // Transform import statements to const { ... } = __require("...");
    let transformed = raw.replace(
      /^import\s+\{([\s\S]*?)\}\s+from\s+["']([^"']+)["'];?\s*$/gm,
      (_, names, spec) => {
        const cleanNames = names
          .split(",")
          .map(s => s.trim())
          .filter(Boolean)
          .map(s => s.replace(/\s+as\s+/, ": "))
          .join(", ");
        return `const { ${cleanNames} } = __require(${JSON.stringify(resolveRel(spec))});`;
      }
    );

    const exportedNames = [];
    let defaultExportName = null;

    transformed = transformed.replace(
      /^export\s+default\s+class\s+([A-Za-z0-9_$]+)/gm,
      (_, name) => {
        defaultExportName = name;
        return `class ${name}`;
      }
    );

    transformed = transformed.replace(
      /^export\s+(async\s+)?(function|class|const|let|var)\s+([A-Za-z0-9_$]+)/gm,
      (_, asyncKw, kw, name) => {
        exportedNames.push(name);
        return `${asyncKw || ""}${kw} ${name}`;
      }
    );

    const exportLines = exportedNames.map(n => `exports.${n} = ${n};`);
    if (defaultExportName) {
      exportLines.push(`exports.default = ${defaultExportName};`);
    }

    chunks.push(
      `__modules[${JSON.stringify(modId)}] = { loaded: false, exports: {}, fn(exports, __require) {\n${transformed}\n${exportLines.join("\n")}\n}};`
    );
  }

  chunks.push(`module.exports = __require("./main.js").default;`);
  return chunks.join("\n\n") + "\n";
}

function main() {
  fs.mkdirSync(DIST_DIR, { recursive: true });
  const bundled = bundleWithRegistry();
  const mainOut = path.join(DIST_DIR, "main.js");
  fs.writeFileSync(mainOut, bundled, "utf8");
  fs.copyFileSync(path.join(__dirname, "manifest.json"), path.join(DIST_DIR, "manifest.json"));
  fs.copyFileSync(path.join(__dirname, "styles.css"), path.join(DIST_DIR, "styles.css"));

  // Verify bundled JS parses cleanly (Node Function constructor syntax check)
  new Function("require", "module", "exports", bundled);

  const sizeKB = (Buffer.byteLength(bundled, "utf8") / 1024).toFixed(1);

  // Deploy to Obsidian vault plugin folder when STUDY_HUB_DEPLOY_DIR is configured
  if (VAULT_PLUGIN_DIR) {
    fs.mkdirSync(VAULT_PLUGIN_DIR, { recursive: true });
    for (const fname of ["main.js", "manifest.json", "styles.css"]) {
      fs.copyFileSync(path.join(DIST_DIR, fname), path.join(VAULT_PLUGIN_DIR, fname));
    }
    console.log(`[study-hub] Built dist/main.js (${sizeKB} KB) & deployed to ${VAULT_PLUGIN_DIR}`);
  } else {
    console.log(`[study-hub] Built dist/main.js (${sizeKB} KB). Set STUDY_HUB_DEPLOY_DIR to auto-deploy.`);
  }
}

main();
