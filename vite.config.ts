import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig({
  // 必须用绝对路径：站点部署在域名根目录，/admin 与 /club 是子路径。
  // 若用相对路径 './'，访问 /admin 时浏览器会把 ./assets/x.js 解析成
  // /admin/assets/x.js → 404（CF Pages 回退成 index.html）→ MIME 报错 → 整页白屏。
  base: '/',
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        admin: path.resolve(__dirname, 'admin.html'),
        club: path.resolve(__dirname, 'club.html'),
      },
    },
  },
});
