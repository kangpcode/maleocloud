import { createHmac, randomBytes } from 'node:crypto'

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function generateTotpSecret(bytes = 20): string {
  const buffer = randomBytes(bytes)
  let bits = ''
  for (const byte of buffer) bits += byte.toString(2).padStart(8, '0')
  let out = ''
  for (let index = 0; index + 5 <= bits.length; index += 5) {
    out += BASE32[Number.parseInt(bits.slice(index, index + 5), 2)]
  }
  return out
}

function base32Decode(secret: string): Buffer {
  const clean = secret.replace(/=+$/g, '').toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = ''
  for (const char of clean) {
    const index = BASE32.indexOf(char)
    if (index === -1) continue
    bits += index.toString(2).padStart(5, '0')
  }
  const bytes: number[] = []
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    bytes.push(Number.parseInt(bits.slice(index, index + 8), 2))
  }
  return Buffer.from(bytes)
}

function hotp(secret: string, counter: number, digits = 6): string {
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', base32Decode(secret)).update(buffer).digest()
  const offset = digest[digest.length - 1]! & 0x0f
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff)
  return String(binary % 10 ** digits).padStart(digits, '0')
}

export function totpCode(secret: string, at: number = Date.now()): string {
  return hotp(secret, Math.floor(at / 30_000))
}

/** Accepts the current step and one step either side to tolerate clock drift. */
export function verifyTotp(secret: string, code: string, at: number = Date.now()): boolean {
  const step = Math.floor(at / 30_000)
  const candidate = code.replace(/\s/g, '')
  for (const drift of [-1, 0, 1]) {
    if (hotp(secret, step + drift) === candidate) return true
  }
  return false
}

export function otpauthUrl(secret: string, account: string, issuer = 'MaleoCloud'): string {
  const label = encodeURIComponent(`${issuer}:${account}`)
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  })
  return `otpauth://totp/${label}?${params.toString()}`
}
