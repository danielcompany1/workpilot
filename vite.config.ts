import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// Vercel serves /api in production. This runs the same handler during `npm run dev`.
function localWelcomeEmail(env: Record<string, string>): Plugin {
  return {
    name: 'workpilot-local-api',
    apply: 'serve',
    configureServer(server) {
      const names = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'MAIL_PROVIDER', 'GMAIL_SMTP_HOST', 'GMAIL_SMTP_PORT', 'GMAIL_SMTP_USER', 'GMAIL_SMTP_APP_PASSWORD', 'RESEND_API_KEY', 'EMAIL_FROM', 'SUPPORT_EMAIL', 'SITE_URL']
      const serverEnv = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
      for (const name of names) if (env[name]) serverEnv[name] ??= env[name]
      server.middlewares.use('/api/send-welcome-email', async (request, response) => {
        const { default: handler } = await server.ssrLoadModule('/api/send-welcome-email.mjs')
        await handler(request, response)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')

  return {
    plugins: [react(), localWelcomeEmail(env)],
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
