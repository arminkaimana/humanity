import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** Injects a strict Content Security Policy into the production HTML (dev mode needs inline styles for hot reload). */
function contentSecurityPolicy(apiBase: string): Plugin {
  let apiOrigin = "";
  try {
    apiOrigin = apiBase ? new URL(apiBase).origin : "";
  } catch {
    apiOrigin = "";
  }
  const policy = [
    "default-src 'none'",
    "script-src 'self' https://challenges.cloudflare.com",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    `connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ""}`,
    "frame-src https://challenges.cloudflare.com",
    "font-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "manifest-src 'self'",
  ].join("; ");
  return {
    name: "humanity-csp",
    apply: "build",
    transformIndexHtml: (html) => html.replace("<!--CSP-->", `<meta http-equiv="Content-Security-Policy" content="${policy}" />`),
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    plugins: [react(), contentSecurityPolicy(env.VITE_API_BASE ?? "")],
    // Workspace packages export TypeScript sources directly; let Vite transform them instead of pre-bundling.
    optimizeDeps: { exclude: ["@humanity/sdk", "@humanity/protocol"] },
    server: { fs: { allow: [repoRoot] } },
    build: {
      target: "es2020",
      manifest: true,
      sourcemap: false,
      modulePreload: { polyfill: false },
      cssCodeSplit: true,
    },
  };
});
