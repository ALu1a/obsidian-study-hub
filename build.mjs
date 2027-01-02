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

export function compactModuleSource(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  let atLineStart = true;
  let prev = "op";
  let pendingControl = false;
  let afterDot = false;
  const parenStack = [];
  const REGEX_AFTER_KEYWORD = new Set([
    "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw",
    "case", "do", "else", "yield", "await", "default", "extends",
  ]);
  const CONTROL_KEYWORDS = new Set(["if", "while", "for", "with", "switch", "catch"]);
  const emit = (s) => out.push(s);
  const isIdStart = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c === "$";
  const isIdPart = (c) => isIdStart(c) || (c >= "0" && c <= "9");

  const skipLineIndent = () => {
    if (!atLineStart) return;
    while (i < n && (src[i] === " " || src[i] === "\t")) i++;
    atLineStart = false;
  };

  const copyEscaped = () => {
    emit(src[i]);
    if (i + 1 < n) {
      emit(src[i + 1]);
      i += 2;
    } else {
      i++;
    }
  };

  const scanString = (quote) => {
    emit(src[i]);
    i++;
    while (i < n) {
      const c = src[i];
      if (c === "\\") {
        copyEscaped();
        continue;
      }
      emit(c);
      i++;
      if (c === quote || c === "\n") break;
    }
    prev = "value";
    pendingControl = false;
    afterDot = false;
  };

  const scanRegex = () => {
    emit(src[i]);
    i++;
    let inClass = false;
    while (i < n) {
      const c = src[i];
      if (c === "\\") {
        copyEscaped();
        continue;
      }
      if (c === "\n") break;
      emit(c);
      i++;
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
    }
    while (i < n && isIdPart(src[i])) {
      emit(src[i]);
      i++;
    }
    prev = "value";
    pendingControl = false;
    afterDot = false;
  };

  const scanTemplate = () => {
    emit(src[i]);
    i++;
    while (i < n) {
      const c = src[i];
      if (c === "\\") {
        copyEscaped();
        continue;
      }
      if (c === "`") {
        emit(c);
        i++;
        break;
      }
      if (c === "$" && src[i + 1] === "{") {
        emit("${");
        i += 2;
        const savedPrev = prev;
        const savedPendingControl = pendingControl;
        const savedAfterDot = afterDot;
        prev = "op";
        pendingControl = false;
        afterDot = false;
        scanCode(true);
        prev = savedPrev;
        pendingControl = savedPendingControl;
        afterDot = savedAfterDot;
        if (i < n && src[i] === "}") {
          emit("}");
          i++;
        }
        atLineStart = false;
        continue;
      }
      if (c === "\n") {
        emit(c);
        i++;
        atLineStart = false;
        continue;
      }
      emit(c);
      i++;
    }
    prev = "value";
    pendingControl = false;
    afterDot = false;
  };

  const scanCode = (untilBrace) => {
    let braceDepth = 0;
    while (i < n) {
      if (atLineStart) skipLineIndent();
      if (i >= n) break;
      const c = src[i];
      if (c === "\n") {
        emit(c);
        i++;
        atLineStart = true;
        continue;
      }
      if (c === " " || c === "\t" || c === "\r") {
        emit(c);
        i++;
        continue;
      }
      if (c === "/" && src[i + 1] === "/") {
        i += 2;
        while (i < n && src[i] !== "\n") i++;
        continue;
      }
      if (c === "/" && src[i + 1] === "*") {
        i += 2;
        let sawNewline = false;
        while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
          if (src[i] === "\n") sawNewline = true;
          i++;
        }
        i += 2;
        if (sawNewline) {
          if (out[out.length - 1] !== "\n") emit("\n");
          atLineStart = true;
        } else {
          emit(" ");
        }
        continue;
      }
      const controlPending = pendingControl;
      pendingControl = false;
      const isMemberAccess = afterDot;
      afterDot = false;
      if (c === "'" || c === '"') {
        scanString(c);
        continue;
      }
      if (c === "`") {
        scanTemplate();
        continue;
      }
      if (c === "/") {
        if (prev === "value") {
          emit("/");
          i++;
          prev = "op";
          continue;
        }
        scanRegex();
        continue;
      }
      if (isIdStart(c)) {
        const start = i;
        while (i < n && isIdPart(src[i])) i++;
        const word = src.slice(start, i);
        emit(word);
        if (isMemberAccess) {
          pendingControl = false;
          prev = "value";
        } else {
          pendingControl = CONTROL_KEYWORDS.has(word) || (word === "await" && controlPending);
          prev = REGEX_AFTER_KEYWORD.has(word) ? "op" : "value";
        }
        continue;
      }
      if (c >= "0" && c <= "9") {
        const start = i;
        while (i < n && (isIdPart(src[i]) || src[i] === ".")) i++;
        emit(src.slice(start, i));
        prev = "value";
        continue;
      }
      if (c === "(") {
        parenStack.push(controlPending);
        emit(c);
        i++;
        prev = "op";
        continue;
      }
      if (c === ")") {
        const wasControl = parenStack.pop() === true;
        emit(c);
        i++;
        prev = wasControl ? "control" : "value";
        continue;
      }
      if (c === "{") {
        braceDepth++;
        emit(c);
        i++;
        prev = "op";
        continue;
      }
      if (c === "}") {
        if (untilBrace && braceDepth === 0) return;
        if (braceDepth > 0) braceDepth--;
        emit(c);
        i++;
        prev = "op";
        continue;
      }
      if ((c === "+" || c === "-") && src[i + 1] === c && prev === "value") {
        emit(c + c);
        i += 2;
        continue;
      }
      if (c === "]") {
        emit(c);
        i++;
        prev = "value";
        continue;
      }
      if (c === "?" && src[i + 1] === "." && !(src[i + 2] >= "0" && src[i + 2] <= "9")) {
        emit("?.");
        i += 2;
        prev = "op";
        afterDot = true;
        continue;
      }
      if (c === "." && src[i + 1] === "." && src[i + 2] === ".") {
        emit("...");
        i += 3;
        prev = "op";
        continue;
      }
      if (c === ".") {
        emit(".");
        i++;
        prev = "op";
        afterDot = true;
        continue;
      }
      emit(c);
      i++;
      prev = "op";
    }
  };

  scanCode(false);
  return out.join("");
}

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

    const body = compactModuleSource(`${transformed}\n${exportLines.join("\n")}`);
    chunks.push(
      `__modules[${JSON.stringify(modId)}] = { loaded: false, exports: {}, fn(exports, __require) {\n${body}\n}};`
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
