import { describe, expect, it } from 'vitest'
import { isBlockedIp, isValidMastodonHostname } from '@/lib/validation/mastodon-host'

/** La garde d'hôte des appels vers une instance : adresses qu'aucun appel serveur ne doit joindre. */
describe('isBlockedIp', () => {
  it.each([
    ['0.0.0.0'],
    ['10.1.2.3'],
    ['127.0.0.1'],
    ['169.254.169.254'],
    ['172.16.0.1'],
    ['172.31.255.255'],
    ['192.168.1.1'],
    ['100.64.0.1'],
    ['192.0.2.1'],
    ['198.18.0.1'],
    ['198.19.255.254'],
    ['224.0.0.1'],
    ['255.255.255.255'],
    ['pas une ip'],
  ])('IPv4 bloquée : %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true)
  })

  it.each([['1.1.1.1'], ['8.8.8.8'], ['172.32.0.1'], ['198.17.255.255'], ['198.20.0.1'], ['100.128.0.1']])(
    'IPv4 publique : %s',
    (ip) => {
      expect(isBlockedIp(ip)).toBe(false)
    },
  )

  it.each([
    ['::'],
    ['::1'],
    ['0:0:0:0:0:0:0:1'],
    // fe80::/10 en entier, pas seulement fe80
    ['fe80::1'],
    ['fe9a::1'],
    ['febf:ffff::1'],
    ['fe80::1%eth0'],
    ['fc00::1'],
    ['fd12:3456::1'],
    ['ff02::1'],
    // IPv4 mappée, en pointé et en hexadécimal
    ['::ffff:127.0.0.1'],
    ['::ffff:7f00:1'],
    ['::FFFF:7F00:0001'],
    ['::ffff:a9fe:a9fe'],
    ['0:0:0:0:0:ffff:c0a8:101'],
    ['::127.0.0.1'],
    // NAT64, 6to4, Teredo, documentation
    ['64:ff9b::7f00:1'],
    ['64:ff9b::8.8.8.8'],
    ['64:ff9b:1::1'],
    ['2002::1'],
    ['2002:7f00:1::'],
    ['2001:0:4136:e378::1'],
    ['2001:db8::1'],
    // illisibles
    ['1::2::3'],
    ['1:2:3:4:5:6:7:8:9'],
    ['gggg::1'],
  ])('IPv6 bloquée : %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true)
  })

  it.each([['2606:4700:4700::1111'], ['2a01:4f8::1'], ['::ffff:8.8.8.8'], ['::ffff:808:808'], ['fec0::1']])(
    'IPv6 publique : %s',
    (ip) => {
      expect(isBlockedIp(ip)).toBe(false)
    },
  )
})

describe('isValidMastodonHostname', () => {
  it('accepte un nom de domaine', () => {
    expect(isValidMastodonHostname('mastodon.social')).toBe(true)
  })
  it.each([['127.0.0.1'], ['[::1]'], ['evil.example:8080'], ['a@b.example'], ['localhost']])('refuse %s', (h) => {
    expect(isValidMastodonHostname(h)).toBe(false)
  })
})
