// Bundles the CLI into a single file so it can be archived and run with Node.js alone.
import { build } from "esbuild";
await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: "dist/humanity.mjs",
  external: ["better-sqlite3"],
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  legalComments: "eof",
});
console.log("Built dist/humanity.mjs");
