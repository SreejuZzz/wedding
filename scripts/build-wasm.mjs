// Builds the Rust physics crate to WebAssembly and puts it where Vite picks it up (web/generated/physics.wasm).
// With the wasm32 standard library installed (`rustup target add wasm32-unknown-unknown`, as CI does) this is a
// plain cargo build. Without it (e.g. an offline machine that has the Rust sources), it rebuilds `core` from
// source with -Zbuild-std.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = "wasm32-unknown-unknown";
const manifest = join(root, "physics", "Cargo.toml");

function hasTargetStd() {
  try {
    const dir = execFileSync("rustc", ["--print", "target-libdir", "--target", TARGET], { encoding: "utf8" }).trim();
    return existsSync(dir) && readdirSync(dir).some((f) => f.startsWith("libcore-"));
  } catch {
    return false;
  }
}

const args = ["build", "--release", "--target", TARGET, "--manifest-path", manifest];
const env = { ...process.env };
if (!hasTargetStd()) {
  console.log(`physics: no prebuilt ${TARGET} standard library, rebuilding core from source`);
  args.push("-Zbuild-std=core,panic_abort");
  env.RUSTC_BOOTSTRAP = "1";
}
execFileSync("cargo", args, { stdio: "inherit", env });

const built = join(root, "physics", "target", TARGET, "release", "physics.wasm");
const out = join(root, "web", "generated", "physics.wasm");
mkdirSync(dirname(out), { recursive: true });
copyFileSync(built, out);
console.log(`physics: ${(statSync(out).size / 1024).toFixed(1)} KB → web/generated/physics.wasm`);
