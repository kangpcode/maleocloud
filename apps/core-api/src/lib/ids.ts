import { randomBytes } from 'node:crypto'

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'

/** Sortable-ish, collision-resistant id: `<prefix>_<20 chars base32>`. */
export function newId(prefix: string): string {
  const bytes = randomBytes(20)
  let out = ''
  for (let index = 0; index < 20; index += 1) {
    out += ALPHABET[bytes[index]! % ALPHABET.length]
  }
  return `${prefix}_${out}`
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

export function invoiceNumber(sequence: number, date = new Date()): string {
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`
  return `MALEO-${stamp}-${String(sequence).padStart(5, '0')}`
}
