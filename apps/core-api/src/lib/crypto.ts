import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import { argon2id, argon2Verify } from 'hash-wasm'
import { env } from '../env.ts'

/* -------------------------------------------------------------------------- */
/* Passwords — Argon2id                                                        */
/* -------------------------------------------------------------------------- */

const ARGON2_PARAMS = {
  parallelism: 1,
  iterations: 3,
  memorySize: 19 * 1024,
  hashLength: 32,
  outputType: 'encoded' as const,
}

export async function hashPassword(password: string): Promise<string> {
  return argon2id({ ...ARGON2_PARAMS, password, salt: randomBytes(16) })
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash })
  } catch {
    return false
  }
}

/* -------------------------------------------------------------------------- */
/* Hashing / signatures                                                        */
/* -------------------------------------------------------------------------- */

export const sha256 = (value: string | Buffer): string =>
  createHash('sha256').update(value).digest('hex')

export const md5 = (value: string): string => createHash('md5').update(value).digest('hex')

export const hmacSha256 = (secret: string, value: string): string =>
  createHmac('sha256', secret).update(value).digest('hex')

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url')

export const randomDigits = (length: number): string => {
  let out = ''
  while (out.length < length) out += String(randomBytes(1)[0]! % 10)
  return out
}

export const randomUserCode = (): string => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(8)
  const chars = [...bytes].map((byte) => alphabet[byte % alphabet.length]!)
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`
}

/* -------------------------------------------------------------------------- */
/* Secret encryption at rest — AES-256-GCM                                     */
/* -------------------------------------------------------------------------- */

const key = scryptSync(env.MALEO_SECRET_KEY, 'maleocloud-secret-v1', 32)

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function decryptSecret(payload: string): string {
  const [version, ivPart, tagPart, dataPart] = payload.split('.')
  if (version !== 'v1' || !ivPart || !tagPart || !dataPart) {
    throw new Error('Malformed encrypted payload')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivPart, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'))
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

export function maskSecret(value: string): string {
  if (value.length <= 8) return '••••••••'
  return `${value.slice(0, 3)}${'•'.repeat(Math.min(18, value.length - 6))}${value.slice(-3)}`
}
