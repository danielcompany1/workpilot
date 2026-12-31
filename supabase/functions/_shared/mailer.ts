import nodemailer from 'npm:nodemailer@6.9.16'

// One place to choose the email provider. Set MAIL_PROVIDER=resend later to switch.
// Supabase blocks outgoing port 587, so Gmail uses its TLS port 465 from here.
type Mail = { to: string; subject: string; html: string; text: string }

export async function createMailer(): Promise<{ send: (mail: Mail) => Promise<void>; close: () => void } | null> {
  const provider = (Deno.env.get('MAIL_PROVIDER') || 'gmail').trim().toLowerCase()
  if (provider === 'resend') {
    const key = Deno.env.get('RESEND_API_KEY')
    const from = Deno.env.get('EMAIL_FROM')
    if (!key || !from) return null
    return {
      send: async mail => {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text }), signal: AbortSignal.timeout(8_000),
        })
        if (!response.ok) throw new Error(`Resend returned ${response.status}`)
      },
      close: () => {},
    }
  }
  const user = Deno.env.get('GMAIL_SMTP_USER')?.trim()
  const pass = Deno.env.get('GMAIL_SMTP_APP_PASSWORD')?.replace(/\s/g, '')
  if (!user || !pass) return null
  const transport = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass }, pool: true, maxConnections: 2, connectionTimeout: 8_000, socketTimeout: 10_000 })
  return { send: async mail => { await transport.sendMail({ from: `WorkPilot <${user}>`, ...mail }) }, close: () => transport.close() }
}

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!))
