import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')

  return {
    plugins: [react()],
    define: {
      __SITE_URL__: JSON.stringify(env.SITE_URL?.trim() ?? ''),
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return
            if (id.includes('/recharts/')) return 'charts'
            if (id.includes('/@supabase/')) return 'supabase'
            if (id.includes('/@tanstack/')) return 'query'
            if (id.includes('/react-router')) return 'router'
            if (id.includes('/lucide-react/')) return 'icons'
            if (id.includes('/react-dom/') || id.includes('/react/')) return 'react'
          },
        },
      },
    },
  }
})
