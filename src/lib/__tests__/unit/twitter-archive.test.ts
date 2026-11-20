import { describe, expect, it } from 'vitest'
import { checkTwitterArchive, twitterArchiveFileType } from '@/lib/twitter_archive'

/**
 * Le contrôle d'un fichier d'archive X avant de l'écrire pour le worker (V3-05) : chaque élément,
 * pas seulement le premier, a un accountId fait de chiffres et un userLink vers ce même compte.
 */

function element(type: 'follower' | 'following', accountId: unknown, userLink?: unknown) {
  return {
    [type]: {
      accountId,
      userLink: userLink ?? `https://twitter.com/intent/user?user_id=${String(accountId)}`,
    },
  }
}

function fichier(type: 'follower' | 'following', elements: unknown[]) {
  return `window.YTD.${type}.part0 = ${JSON.stringify(elements, null, 2)}`
}

describe('checkTwitterArchive', () => {
  it('accepte une archive bien formée et compte ses éléments', () => {
    const contenu = fichier('following', [element('following', '12'), element('following', '18446744073709551615')])
    expect(checkTwitterArchive(contenu, 'following')).toEqual({ ok: true, count: 2 })
  })

  it('accepte une archive vide', () => {
    expect(checkTwitterArchive('window.YTD.follower.part0 = []', 'follower')).toEqual({ ok: true, count: 0 })
  })

  it('accepte un userLink sur x.com', () => {
    const contenu = fichier('follower', [element('follower', '42', 'https://x.com/intent/user?user_id=42')])
    expect(checkTwitterArchive(contenu, 'follower').ok).toBe(true)
  })

  it('refuse un accountId avec un guillemet au 2e élément (injection dans le CSV du worker)', () => {
    const contenu = fichier('following', [
      element('following', '12'),
      element('following', '12345"\n"00000000-0000-0000-0000-000000000000","12345'),
    ])
    expect(checkTwitterArchive(contenu, 'following')).toEqual({ ok: false, reason: 'entry 1: invalid accountId' })
  })

  it('refuse un accountId avec un saut de ligne au 2e élément', () => {
    const contenu = fichier('follower', [element('follower', '12'), element('follower', '12\n13')])
    expect(checkTwitterArchive(contenu, 'follower').ok).toBe(false)
  })

  it('refuse un accountId numérique (non chaîne), vide, ou de plus de 20 chiffres', () => {
    for (const id of [12, '', '123456789012345678901', '-1', '1e5', ' 12']) {
      const contenu = fichier('following', [element('following', '1'), element('following', id, 'x')])
      expect(checkTwitterArchive(contenu, 'following').ok).toBe(false)
    }
  })

  it('refuse un userLink qui ne pointe pas sur le même compte', () => {
    const contenu = fichier('following', [
      element('following', '12'),
      element('following', '13', 'https://twitter.com/intent/user?user_id=14'),
    ])
    expect(checkTwitterArchive(contenu, 'following')).toEqual({ ok: false, reason: 'entry 1: invalid userLink' })
  })

  it('refuse un élément du mauvais type (follower dans following.js)', () => {
    const contenu = fichier('following', [element('following', '1'), element('follower', '2')])
    expect(checkTwitterArchive(contenu, 'following').ok).toBe(false)
  })

  it('refuse un préfixe absent, une autre partie, un JSON invalide, un objet', () => {
    expect(checkTwitterArchive('[]', 'following').ok).toBe(false)
    expect(checkTwitterArchive('window.YTD.following.part1 = []', 'following').ok).toBe(false)
    expect(checkTwitterArchive('window.YTD.follower.part0 = []', 'following').ok).toBe(false)
    expect(checkTwitterArchive('window.YTD.following.part0 = [', 'following').ok).toBe(false)
    expect(checkTwitterArchive('window.YTD.following.part0 = {}', 'following').ok).toBe(false)
    expect(checkTwitterArchive('window.YTD.following.part0 = [null]', 'following').ok).toBe(false)
  })

  it('traite 2 Mo de `${${${…` en moins de 200 ms (refus, sans regex lente)', () => {
    const contenu = `window.YTD.following.part0 = ${'${'.repeat(1024 * 1024)}`
    const debut = performance.now()
    expect(checkTwitterArchive(contenu, 'following').ok).toBe(false)
    expect(performance.now() - debut).toBeLessThan(200)
  })
})

describe('twitterArchiveFileType', () => {
  it('ne reconnaît que follower.js et following.js', () => {
    expect(twitterArchiveFileType('follower.js')).toBe('follower')
    expect(twitterArchiveFileType('Following.JS')).toBe('following')
    expect(twitterArchiveFileType('follower-part1.js')).toBeNull()
    expect(twitterArchiveFileType('../following.js')).toBeNull()
    expect(twitterArchiveFileType('archive.zip')).toBeNull()
  })
})
