import { describe, expect, it } from 'vitest'
import { buildWelcomeEmail, escapeHtml, isValidEmailAddress } from './welcome-email.mjs'

describe('WorkPilot welcome email', () => {
  it('escapes personalized names before adding them to the HTML email', () => {
    const message = buildWelcomeEmail({ name: '<script>alert("x")</script>', siteUrl: 'https://workpilot-alpha.vercel.app' })
    expect(message.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(message.html).not.toContain('<script>alert')
    expect(message.text).toContain('<script>alert("x")</script>')
  })

  it('uses the project logo, canonical login link, and plain text alternative', () => {
    const message = buildWelcomeEmail({ name: 'Jamie Taylor', siteUrl: 'https://workpilot-alpha.vercel.app' })
    expect(message.subject).toBe('Welcome to WorkPilot')
    expect(message.html).toContain('https://workpilot-alpha.vercel.app/workpilot-logo.png')
    expect(message.html).toContain('https://workpilot-alpha.vercel.app/login')
    expect(message.html).toContain('Proceed to Login')
    expect(message.text).toContain('Proceed to Login: https://workpilot-alpha.vercel.app/login')
  })

  it('rejects malformed recipient addresses and falls back to the published support address', () => {
    expect(isValidEmailAddress('owner@example.com')).toBe(true)
    expect(isValidEmailAddress('bad\r\nBcc: someone@example.com')).toBe(false)
    const message = buildWelcomeEmail({ name: '', siteUrl: 'https://workpilot-alpha.vercel.app', supportEmail: 'bad-address' })
    expect(message.html).toContain('mailto:hello@workpilot.app')
    expect(message.text).toContain('hello@workpilot.app')
  })

  it('escapes all HTML special characters', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;')
  })
})
