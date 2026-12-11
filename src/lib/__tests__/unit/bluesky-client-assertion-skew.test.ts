import { describe, expect, it } from 'vitest'
import { JoseKey } from '@atproto/jwk-jose'
import {
  backdateIssuedAt,
  CLIENT_ASSERTION_IAT_BACKDATE_SECONDS,
} from '../../services/blueskyClientAssertionSkew'

function claims(jwt: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'))
}

describe('backdateIssuedAt', () => {
  it('moves iat a few seconds into the past, leaves exp and the rest alone', async () => {
    const key = backdateIssuedAt(await JoseKey.generate(['ES256'], 'k1'))
    const now = Math.floor(Date.now() / 1000)
    const jwt = await key.createJwt(
      { alg: 'ES256' },
      { iss: 'client', sub: 'client', aud: 'https://as.example', jti: 'n1', iat: now, exp: now + 60 },
    )
    const c = claims(jwt)
    expect(c.iat).toBe(now - CLIENT_ASSERTION_IAT_BACKDATE_SECONDS)
    expect(c.exp).toBe(now + 60)
    expect(c.jti).toBe('n1')
    // still a valid signature from the same key
    await expect(key.verifyJwt(jwt as any, { audience: 'https://as.example' })).resolves.toBeTruthy()
  })

  it('does not add an iat when the payload has none', async () => {
    const key = backdateIssuedAt(await JoseKey.generate(['ES256'], 'k1'))
    const jwt = await key.createJwt({ alg: 'ES256' }, { iss: 'client' })
    expect(claims(jwt).iat).toBeUndefined()
  })
})
