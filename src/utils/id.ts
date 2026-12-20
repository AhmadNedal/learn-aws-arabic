const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

export function uid(prefix = '', size = 8): string {
  let out = ''
  const bytes = new Uint8Array(size)
  crypto.getRandomValues(bytes)
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length]
  return prefix ? `${prefix}-${out}` : out
}
