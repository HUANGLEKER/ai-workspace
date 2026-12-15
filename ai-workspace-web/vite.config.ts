import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('markdown-it') || id.includes('highlight.js') || id.includes('dompurify'))
            return 'markdown'
          if (id.includes('@xyflow')) return 'xyflow-vendor'
          if (id.includes('@tanstack/react-table')) return 'tanstack-table'
          if (id.includes('@tanstack')) return 'tanstack-vendor'
          if (id.includes('@radix-ui')) return 'radix-vendor'
          if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor'
        },
      },
    },
  },
  server: {
    port: 3000,
    open: true,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
})
