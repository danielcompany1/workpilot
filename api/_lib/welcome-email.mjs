const fallbackSupportEmail = 'hello@workpilot.app'

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function buildWelcomeEmail({ name, siteUrl, supportEmail = fallbackSupportEmail }) {
  const normalizedName = String(name || 'there').replace(/\s+/g, ' ').trim().slice(0, 120) || 'there'
  const safeName = escapeHtml(normalizedName)
  const safeSupportEmail = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(supportEmail) ? supportEmail : fallbackSupportEmail
  const loginUrl = new URL('/login', siteUrl).toString()
  const logoUrl = new URL('/workpilot-logo.png', siteUrl).toString()
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Welcome to WorkPilot</title></head>
<body style="margin:0;padding:0;background:#f5f7fb;font-family:Arial,Helvetica,sans-serif;color:#17213a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;background:#f5f7fb;"><tr><td align="center" style="padding:32px 14px;">
    <table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="width:560px;max-width:100%;border-collapse:separate;background:#fff;border:1px solid #e8ebf2;border-radius:16px;overflow:hidden;">
      <tr><td style="padding:36px 38px 30px;">
        <img src="${escapeHtml(logoUrl)}" width="204" alt="WorkPilot" style="display:block;width:204px;height:auto;max-width:100%;border:0;margin:0 0 30px;">
        <p style="margin:0 0 9px;color:#5b6a88;font-size:11px;font-weight:700;letter-spacing:1.7px;text-transform:uppercase;">WELCOME TO WORKPILOT</p>
        <h1 style="margin:0 0 14px;color:#111c38;font-size:30px;line-height:1.2;letter-spacing:-.7px;">Welcome, ${safeName}.</h1>
        <p style="margin:0 0 15px;color:#65728a;font-size:15px;line-height:1.7;">Your email address is verified, and your WorkPilot account is ready.</p>
        <p style="margin:0 0 25px;color:#65728a;font-size:15px;line-height:1.7;">WorkPilot keeps your bookings, customers and jobs together in one simple workspace, so you can spend more time doing great work.</p>
        <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;margin:0 0 23px;"><tr><td align="center" bgcolor="#3867f4" style="border-radius:9px;">
          <a href="${escapeHtml(loginUrl)}" style="display:inline-block;padding:15px 24px;border:1px solid #3867f4;border-radius:9px;color:#fff;background:#3867f4;font-size:15px;font-weight:700;line-height:1.2;text-decoration:none;">Proceed to Login</a>
        </td></tr></table>
        <p style="margin:0;color:#8993a7;font-size:12px;line-height:1.65;">If the button doesn’t work, copy this address into your browser:<br><a href="${escapeHtml(loginUrl)}" style="color:#3867f4;word-break:break-all;">${escapeHtml(loginUrl)}</a></p>
      </td></tr>
      <tr><td style="padding:18px 38px;background:#fafbfe;border-top:1px solid #edf0f5;color:#929bad;font-size:11px;line-height:1.7;">
        <strong style="color:#5b6881;">WorkPilot</strong> · A calmer way to manage service business work.<br>
        <a href="${escapeHtml(siteUrl)}" style="color:#71809a;text-decoration:underline;">Visit WorkPilot</a> &nbsp;·&nbsp; <a href="mailto:${escapeHtml(safeSupportEmail)}" style="color:#71809a;text-decoration:underline;">Contact support</a>
      </td></tr>
    </table>
    <p style="margin:17px 0 0;color:#a2aabb;font-size:10px;line-height:1.5;">You received this message because you verified a WorkPilot account.</p>
  </td></tr></table>
</body></html>`
  const text = `Welcome to WorkPilot, ${normalizedName}!\n\nYour email address is verified, and your WorkPilot account is ready. WorkPilot keeps your bookings, customers and jobs together in one simple workspace, so you can spend more time doing great work.\n\nProceed to Login: ${loginUrl}\n\nQuestions? Contact ${safeSupportEmail}`
  return { subject: 'Welcome to WorkPilot', html, text }
}

export function isValidEmailAddress(value) {
  return typeof value === 'string' && value.length <= 320 && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value)
}
