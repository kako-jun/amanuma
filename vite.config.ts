import { defineConfig } from 'vite'
import { jstBuildDate } from './build-date'

// https://vitejs.dev/config/
export default defineConfig({
  base: '/',
  define: {
    __BUILD_DATE__: JSON.stringify(jstBuildDate()),
  },
  server: {
    port: 3000,
    open: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
})
