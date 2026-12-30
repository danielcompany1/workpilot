import net from 'node:net'
import tls from 'node:tls'
import { randomUUID } from 'node:crypto'

const SMTP_TIMEOUT_MS = 8_000

class SmtpResponseReader {
  constructor(socket) {
    this.socket = socket
    this.buffer = ''
    this.lines = []
    this.waiters = []
    this.failure = null
    this.onData = chunk => {
      this.buffer += chunk.toString('utf8')
      this.flush()
    }
    this.onFailure = error => {
      this.failure = error instanceof Error ? error : new Error('SMTP connection closed')
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer)
        waiter.reject(this.failure)
      }
    }
    socket.on('data', this.onData)
    socket.on('error', this.onFailure)
    socket.on('close', this.onFailure)
  }

  dispose() {
    this.socket.off('data', this.onData)
    this.socket.off('error', this.onFailure)
    this.socket.off('close', this.onFailure)
  }

  consume() {
    while (true) {
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) return null
      const line = this.buffer.slice(0, newline).replace(/\r$/, '')
      this.buffer = this.buffer.slice(newline + 1)
      this.lines.push(line)
      const final = line.match(/^(\d{3}) (.*)$/)
      if (final) {
        const response = { code: Number(final[1]), lines: this.lines }
        this.lines = []
        return response
      }
      if (!/^\d{3}-/.test(line)) throw new Error('SMTP returned an invalid response')
    }
  }

  flush() {
    while (this.waiters.length) {
      let response
      try { response = this.consume() } catch (error) {
        const waiter = this.waiters.shift()
        clearTimeout(waiter.timer)
        waiter.reject(error)
        continue
      }
      if (!response) return
      const waiter = this.waiters.shift()
      clearTimeout(waiter.timer)
      waiter.resolve(response)
    }
  }

  readResponse() {
    if (this.failure) return Promise.reject(this.failure)
    try {
      const response = this.consume()
      if (response) return Promise.resolve(response)
    } catch (error) {
      return Promise.reject(error)
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null }
      waiter.timer = setTimeout(() => {
        this.waiters = this.waiters.filter(candidate => candidate !== waiter)
        reject(new Error('SMTP response timed out'))
      }, SMTP_TIMEOUT_MS)
      this.waiters.push(waiter)
    })
  }
}

function expect(response, expected, operation) {
  const accepted = Array.isArray(expected) ? expected : [expected]
  if (!accepted.includes(response.code)) throw new Error(`SMTP ${operation} failed (${response.code})`)
}

async function command(socket, reader, value, expected, operation) {
  socket.write(`${value}\r\n`)
  expect(await reader.readResponse(), expected, operation)
}

function connect(socket, eventName) {
  return new Promise((resolve, reject) => {
    const onError = error => { cleanup(); reject(error) }
    const onConnect = () => { cleanup(); resolve() }
    const cleanup = () => {
      socket.off('error', onError)
      socket.off(eventName, onConnect)
    }
    socket.once('error', onError)
    socket.once(eventName, onConnect)
  })
}

function base64Lines(value) {
  return Buffer.from(value, 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? ''
}

export async function sendGmailWelcome({ to, from, html, text, subject, host = 'smtp.gmail.com', port = 587, username, appPassword, siteHost }) {
  if (!username || !appPassword || !to || !from) throw new Error('SMTP settings are incomplete')
  if (host !== 'smtp.gmail.com' || Number(port) !== 587) throw new Error('Gmail SMTP must use smtp.gmail.com on port 587')

  let socket = net.createConnection({ host, port: Number(port) })
  socket.setTimeout(SMTP_TIMEOUT_MS, () => socket.destroy(new Error('SMTP socket timed out')))
  let reader = new SmtpResponseReader(socket)
  try {
    await connect(socket, 'connect')
    expect(await reader.readResponse(), 220, 'greeting')
    await command(socket, reader, `EHLO ${siteHost}`, 250, 'EHLO')
    await command(socket, reader, 'STARTTLS', 220, 'STARTTLS')
    reader.dispose()

    const secureSocket = tls.connect({ socket, servername: host, minVersion: 'TLSv1.2' })
    secureSocket.setTimeout(SMTP_TIMEOUT_MS, () => secureSocket.destroy(new Error('SMTP TLS socket timed out')))
    await connect(secureSocket, 'secureConnect')
    socket = secureSocket
    reader = new SmtpResponseReader(socket)
    await command(socket, reader, `EHLO ${siteHost}`, 250, 'secure EHLO')
    await command(socket, reader, 'AUTH LOGIN', 334, 'authentication')
    await command(socket, reader, Buffer.from(username, 'utf8').toString('base64'), 334, 'username authentication')
    await command(socket, reader, Buffer.from(appPassword.replace(/\s/g, ''), 'utf8').toString('base64'), 235, 'password authentication')
    await command(socket, reader, `MAIL FROM:<${from}>`, 250, 'sender')
    await command(socket, reader, `RCPT TO:<${to}>`, [250, 251], 'recipient')
    await command(socket, reader, 'DATA', 354, 'message start')

    const boundary = `workpilot-${randomUUID()}`
    const encodedSubject = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`
    const message = [
      `From: WorkPilot <${from}>`,
      `To: ${to}`,
      `Subject: ${encodedSubject}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${randomUUID()}@${siteHost}>`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(text),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(html),
      `--${boundary}--`,
      '',
    ].join('\r\n')
    const stuffed = message.replace(/(^|\r\n)\./g, '$1..')
    socket.write(`${stuffed}\r\n.\r\n`)
    expect(await reader.readResponse(), 250, 'message delivery')
    try { await command(socket, reader, 'QUIT', 221, 'quit') } catch { /* delivery already received a successful SMTP response */ }
  } finally {
    reader.dispose()
    socket.destroy()
  }
}
