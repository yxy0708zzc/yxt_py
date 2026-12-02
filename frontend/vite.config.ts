import vue from "@vitejs/plugin-vue";
import { defineConfig, loadEnv } from "vite";

// 前端只负责构建静态资源；所有接口由 Python 后端提供（同源）。
// 开发时用 proxy 把 /api 转到本地后端，生产环境由后端直接托管 dist。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const basePath = (process.env.VITE_BASE_PATH || env.VITE_BASE_PATH || "/").trim();
  const apiTarget = env.YXT_API_TARGET || "http://127.0.0.1:8702";

  return {
    base: basePath,
    plugins: [vue()],
    server: {
      host: "localhost",
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": { target: apiTarget, changeOrigin: false, ws: true, secure: false },
      },
    },
    build: {
      outDir: "dist",
      sourcemap: false,
    },
  };
});
