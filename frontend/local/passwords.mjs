import { argon2, argon2Sync, scrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
const argon = promisify(argon2),
  legacy = promisify(scrypt)
const parameters = (secret, salt) => ({
  message: secret,
  nonce: Buffer.from(salt, 'hex'),
  parallelism: 1,
  tagLength: 64,
  memory: 19456,
  passes: 2,
})
const encode = (value) => `argon2id:${value.toString('hex')}`
export function hashPasswordSync(secret, salt) {
  return encode(argon2Sync('argon2id', parameters(secret, salt)))
}
export async function newPassword(secret) {
  const salt = randomBytes(16).toString('hex')
  return { salt, hash: encode(await argon('argon2id', parameters(secret, salt))) }
}
export async function verifyPassword(secret, user) {
  const modern = user.password_hash.startsWith('argon2id:')
  const actual = modern
    ? await argon('argon2id', parameters(secret, user.salt))
    : await legacy(secret, user.salt, 64)
  const expected = Buffer.from(
    modern ? user.password_hash.slice('argon2id:'.length) : user.password_hash,
    'hex',
  )
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
