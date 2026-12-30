import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");

function listFilesRecursive(dir, ext = null) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(abs, ext));
    } else if (!ext || entry.name.endsWith(ext)) {
      out.push(abs);
    }
  }
  return out;
}

function stripCssCommentsAndStrings(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
}

test("build.mjs produces valid dist artifacts and dist/main.js loads cleanly with mocked obsidian module", () => {
  // Run build in isolated env so STUDY_HUB_DEPLOY_DIR never writes outside dist/ during tests
  execFileSync(process.execPath, [path.join(ROOT, "build.mjs")], {
    cwd: ROOT,
    env: { ...process.env, STUDY_HUB_DEPLOY_DIR: "" },
    stdio: "pipe",
  });

  const distMainPath = path.join(DIST_DIR, "main.js");
  const distManifestPath = path.join(DIST_DIR, "manifest.json");
  const distCssPath = path.join(DIST_DIR, "styles.css");

  assert.ok(fs.existsSync(distMainPath), "dist/main.js must exist");
  assert.ok(fs.existsSync(distManifestPath), "dist/manifest.json must exist");
  assert.ok(fs.existsSync(distCssPath), "dist/styles.css must exist");

  assert.equal(
    fs.readFileSync(distManifestPath, "utf8"),
    fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"),
    "dist/manifest.json must match root manifest.json"
  );
  assert.equal(
    fs.readFileSync(distCssPath, "utf8"),
    fs.readFileSync(path.join(ROOT, "styles.css"), "utf8"),
    "dist/styles.css must match root styles.css"
  );

  const bundleCode = fs.readFileSync(distMainPath, "utf8");
  assert.ok(bundleCode.length > 10000, "dist/main.js unexpectedly small");

  // Ensure no untransformed top-level ES import/export leaked into the CJS bundle
  assert.doesNotMatch(
    bundleCode,
    /^\s*import\s+[\s\S]*?\s+from\s+["'][^"']+["']/m,
    "dist/main.js must not contain untransformed ES import statements"
  );
  assert.doesNotMatch(
    bundleCode,
    /^\s*export\s+(default\s+)?(async\s+)?(function|class|const|let|var)\s+/m,
    "dist/main.js must not contain untransformed ES export statements"
  );

  // Execute bundled CommonJS module in an isolated VM with a minimal Obsidian mock
  class MockPlugin {
    constructor(app, manifest) {
      this.app = app;
      this.manifest = manifest;
    }
  }
  class MockItemView {}
  class MockMarkdownRenderChild {}
  class MockComponent {}
  class MockNotice {}
  class MockTFile {}
  class MockTFolder {}

  const mockObsidian = {
    Plugin: MockPlugin,
    ItemView: MockItemView,
    MarkdownRenderChild: MockMarkdownRenderChild,
    MarkdownRenderer: { render: async () => {} },
    Notice: MockNotice,
    Component: MockComponent,
    TFile: MockTFile,
    TFolder: MockTFolder,
  };

  const sandboxModule = { exports: {} };
  const context = vm.createContext({
    require: (id) => {
      if (id === "obsidian") return mockObsidian;
      throw new Error(`Unexpected runtime require in bundle: ${id}`);
    },
    module: sandboxModule,
    exports: sandboxModule.exports,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    Date,
    Math,
    Map,
    Set,
  });

  vm.runInContext(bundleCode, context, { filename: "dist/main.js" });

  const PluginClass = sandboxModule.exports;
  assert.equal(typeof PluginClass, "function", "dist/main.js must export default plugin class");
  assert.equal(PluginClass.prototype instanceof MockPlugin, true, "exported class must extend obsidian.Plugin");
  assert.equal(typeof PluginClass.prototype.onload, "function");
  assert.equal(typeof PluginClass.prototype.onunload, "function");
  assert.equal(typeof PluginClass.prototype.openHubTab, "function");
  assert.equal(typeof PluginClass.prototype.toggleClozeMode, "function");

  const manifest = JSON.parse(fs.readFileSync(distManifestPath, "utf8"));
  const instance = new PluginClass({}, manifest);
  assert.equal(instance.manifest.id, "study-hub");
});

test("manifest.json and package.json metadata are valid and versions match", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

  for (const field of ["id", "name", "version", "minAppVersion", "description", "author"]) {
    assert.equal(typeof manifest[field], "string", `manifest.${field} must be a string`);
    assert.ok(manifest[field].trim().length > 0, `manifest.${field} must be non-empty`);
  }
  assert.equal(typeof manifest.isDesktopOnly, "boolean");
  assert.equal(manifest.isDesktopOnly, false, "plugin targets both desktop and mobile");
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "manifest.version must be SemVer");
  assert.equal(manifest.version, pkg.version, "manifest.json and package.json versions must stay in sync");
});

test("styles.css and CSS snippets have balanced braces", () => {
  const cssFiles = [
    path.join(ROOT, "styles.css"),
    ...listFilesRecursive(path.join(ROOT, "snippets"), ".css"),
  ];
  assert.ok(cssFiles.length >= 2, "expected styles.css and snippet css files");

  for (const file of cssFiles) {
    const raw = fs.readFileSync(file, "utf8");
    assert.ok(raw.trim().length > 0, `${path.relative(ROOT, file)} must not be empty`);
    const cleaned = stripCssCommentsAndStrings(raw);
    let depth = 0;
    for (const ch of cleaned) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      assert.ok(depth >= 0, `unexpected closing brace in ${path.relative(ROOT, file)}`);
    }
    assert.equal(depth, 0, `unclosed brace(s) in ${path.relative(ROOT, file)}`);
  }
});

test("src/ remains mobile-compatible (no Node built-ins) and repo has no hardcoded local drive paths", () => {
  const srcFiles = listFilesRecursive(path.join(ROOT, "src"), ".js");
  assert.ok(srcFiles.length >= 5);

  const nodeImportPattern = /(?:from\s+["']node:|require\(\s*["'](?:node:)?(?:fs|path|child_process|os|crypto)["']\s*\))/;
  const localDrivePathPattern = /(?:[A-Z]:\\\\|\/Users\/[^/\s]+|C:\/Users\/)/i;

  for (const file of srcFiles) {
    const rel = path.relative(ROOT, file);
    const content = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(content, nodeImportPattern, `${rel} must not import Node built-ins (breaks Obsidian mobile)`);
    assert.doesNotMatch(content, localDrivePathPattern, `${rel} must not contain hardcoded local paths`);
  }

  const buildContent = fs.readFileSync(path.join(ROOT, "build.mjs"), "utf8");
  assert.doesNotMatch(buildContent, localDrivePathPattern, "build.mjs must not hardcode local drive paths");
});
