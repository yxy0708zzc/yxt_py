// 仅本机调试用的 vite 配置包装：不改动交付的 vite.config.ts，
// 只把 dev server 换到空闲端口，并把账户/后端接口代理指向本机独立后端。
import { defineConfig, mergeConfig } from "vite";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import base from "./vite.config";

const backend = process.env.YXT_LOCAL_BACKEND || "https://127.0.0.1:8602";
const port = Number(process.env.YXT_LOCAL_PORT || 5174);

// 开发服务器同样启用 HTTPS，保证「浏览器 → Vite」这一段也加密（与线上一致）。
// 证书复用 tools/make-dev-cert.mjs 生成的自签证书；可用 YXT_LOCAL_TLS=off 关闭。
const certPath =
  process.env.YXT_LOCAL_TLS_CERT ||
  fileURLToPath(new URL("./.local-data/tls/dev-cert.pem", import.meta.url));
const keyPath =
  process.env.YXT_LOCAL_TLS_KEY ||
  fileURLToPath(new URL("./.local-data/tls/dev-key.pem", import.meta.url));
const httpsOptions =
  process.env.YXT_LOCAL_TLS !== "off" && existsSync(certPath) && existsSync(keyPath)
    ? { key: readFileSync(keyPath), cert: readFileSync(certPath) }
    : undefined;

export default defineConfig((env) => {
  const resolved = (typeof base === "function" ? base(env) : base) as Record<
    string,
    unknown
  >;
  return mergeConfig(resolved, {
    server: {
      host: "localhost",
      port,
      strictPort: true,
      ...(httpsOptions ? { https: httpsOptions } : {}),
      // changeOrigin 必须保持 false：后端 validateOrigin 要求 Origin 与 Host 一致。
      // secure:false 允许后端使用自签证书（tools/make-dev-cert.mjs 生成）。
      proxy: {
        "/api/v1": { target: backend, changeOrigin: false, ws: true, secure: false },
        "/api/local-auth": { target: backend, changeOrigin: false, secure: false },
      },
    },
  });
});
