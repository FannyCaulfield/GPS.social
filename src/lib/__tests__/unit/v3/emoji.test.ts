import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EMOJI_DATA_URL, EMOJI_RECENT_MAX, emojiLocale, insertAtSelection, parseRecentEmojis, pushRecentEmoji } from '@/lib/v3/emoji'

describe('les emojis de la rédaction (27/11)', () => {
  it('insère à la place de la sélection, le curseur juste après', () => {
    expect(insertAtSelection('Bonjour !', '👋', { start: 7, end: 7 })).toEqual({ text: 'Bonjour👋 !', caret: 9 })
    expect(insertAtSelection('Bonjour tout le monde', '🌍', { start: 8, end: 21 })).toEqual({ text: 'Bonjour 🌍', caret: 10 })
  })

  it('sans sélection connue : à la fin ; une sélection hors du texte est ramenée dedans', () => {
    expect(insertAtSelection('Salut', '🙂', null)).toEqual({ text: 'Salut🙂', caret: 7 })
    expect(insertAtSelection('Salut', '🙂', { start: null, end: null })).toEqual({ text: 'Salut🙂', caret: 7 })
    expect(insertAtSelection('Salut', '🙂', { start: 99, end: 120 })).toEqual({ text: 'Salut🙂', caret: 7 })
    expect(insertAtSelection('', '🎉', { start: 0, end: 0 })).toEqual({ text: '🎉', caret: 2 })
  })

  it('les récents : en tête, sans doublon, plafonnés ; une valeur abîmée = liste vide', () => {
    expect(pushRecentEmoji(['😀', '🎉'], '🎉')).toEqual(['🎉', '😀'])
    const many = Array.from({ length: EMOJI_RECENT_MAX }, (_, i) => String.fromCodePoint(0x1f600 + i))
    expect(pushRecentEmoji(many, '🚀')).toHaveLength(EMOJI_RECENT_MAX)
    expect(pushRecentEmoji(many, '🚀')[0]).toBe('🚀')
    expect(parseRecentEmojis(null)).toEqual([])
    expect(parseRecentEmojis('pas du json')).toEqual([])
    expect(parseRecentEmojis('{"a":1}')).toEqual([])
    expect(parseRecentEmojis(JSON.stringify(['😀', 3, '', 'x'.repeat(40), '🎉']))).toEqual(['😀', '🎉'])
  })

  it('les données sont servies par l’app, en fr et en en (aucun CDN)', () => {
    expect(EMOJI_DATA_URL.startsWith('/')).toBe(true)
    expect(emojiLocale('fr')).toBe('fr')
    expect(emojiLocale('en')).toBe('en')
    expect(emojiLocale('es')).toBe('en')
    for (const locale of ['fr', 'en']) {
      for (const file of ['data', 'messages']) {
        const raw = readFileSync(join(process.cwd(), 'public', EMOJI_DATA_URL, locale, `${file}.json`), 'utf8')
        expect(() => JSON.parse(raw)).not.toThrow()
      }
    }
    const fr = JSON.parse(readFileSync(join(process.cwd(), 'public', EMOJI_DATA_URL, 'fr', 'data.json'), 'utf8')) as Array<{ emoji: string; label: string }>
    expect(fr.find((e) => e.emoji === '🚀')?.label).toBe('fusée')
  })
})
