import { build } from "esbuild";
import { readdirSync, rmSync } from "node:fs";

// Every .ts file in src/handlers is one Lambda and becomes one bundle.
const entryPoints = readdirSync("src/handlers")
  .filter((f) => f.endsWith(".ts"))
  .map((f) => `src/handlers/${f}`);

// Start clean so a deleted handler can never leave a stale file behind.
rmSync("dist", { recursive: true, force: true });

await build({
  entryPoints,
  outbase: "src/handlers", // src/handlers/x.ts becomes dist/x.mjs
  outdir: "dist",
  outExtension: { ".js": ".mjs" }, // .mjs makes Lambda treat the file as an ES module
  bundle: true, // copy imported code (src/lib, zod) into each output file
  platform: "node",
  target: "node24",
  format: "esm",
  external: ["@aws-sdk/*"], // the Lambda runtime already provides AWS SDK v3
  logLevel: "info",
});