import { describe, expect, it } from 'vitest'
import { API_ERROR_CODES } from '@/lib/api-errors'
import {
  CLIENT_ERROR_CODES,
  errorMessagesNamespace,
  getErrorRecovery,
  isApiErrorCode,
  isClientErrorCode,
  isErrorCode,
} from '@/lib/client-errors'
import { responseErrorCode } from '@/lib/v3/archive/sendArchive'
import fr from '../../../../messages/fr.json'
import en from '../../../../messages/en.json'

describe('client-errors', () => {
  it('codes front en ERR_(CLIENT|NET)_<CAS>, distincts des codes API', () => {
    for (const code of CLIENT_ERROR_CODES) {
      expect(code).toMatch(/^ERR_(CLIENT|NET)_[A-Z0-9_]+$/)
      expect((API_ERROR_CODES as readonly string[]).includes(code)).toBe(false)
    }
  })

  it('reconnaît les deux familles', () => {
    expect(isApiErrorCode('ERR_UPLOAD_TOO_LARGE')).toBe(true)
    expect(isClientErrorCode('ERR_UPLOAD_TOO_LARGE')).toBe(false)
    expect(isClientErrorCode('ERR_NET_OFFLINE')).toBe(true)
    expect(isErrorCode('ERR_NET_OFFLINE')).toBe(true)
    expect(isErrorCode('toString')).toBe(false)
    expect(isErrorCode('ERR_NOPE')).toBe(false)
  })

  it('recovery : hors ligne se réessaie, un fichier refusé non', () => {
    expect(getErrorRecovery('ERR_NET_OFFLINE')).toBe('retry')
    expect(getErrorRecovery('ERR_CLIENT_ARCHIVE_UNKNOWN')).toBe('back')
    expect(getErrorRecovery('ERR_AUTH_DENIED')).toBe('back')
    expect(getErrorRecovery('ERR_SRV_UNAVAILABLE')).toBe('retry')
  })

  it.each([
    ['fr', fr],
    ['en', en],
  ])('textes %s : un titre et un corps pour chaque code front, et pour ERR_AUTH_DENIED', (_locale, messages) => {
    const all = messages as Record<string, Record<string, { title?: string; body?: string }>>
    for (const code of [...CLIENT_ERROR_CODES, 'ERR_AUTH_DENIED' as const]) {
      const entry = all[errorMessagesNamespace(code)][code]
      expect(entry?.title, code).toBeTruthy()
      expect(entry?.body, code).toBeTruthy()
    }
  })
})

describe('responseErrorCode', () => {
  it('lit le code de la route', () => {
    expect(responseErrorCode(400, { error: 'x', code: 'ERR_UPLOAD_INVALID_FORMAT' })).toBe('ERR_UPLOAD_INVALID_FORMAT')
  })
  it.each([
    [413, 'ERR_UPLOAD_TOO_LARGE'],
    [429, 'ERR_SRV_RATE_LIMITED'],
    [401, 'ERR_AUTH_REQUIRED'],
    [502, 'ERR_SRV_UNAVAILABLE'],
    [500, 'ERR_SRV_INTERNAL'],
  ])('sans code (proxy, page HTML) : %i → %s', (status, code) => {
    expect(responseErrorCode(status, null)).toBe(code)
    expect(responseErrorCode(status, { code: 'ERR_INVENTÉ' })).toBe(code)
  })
})
