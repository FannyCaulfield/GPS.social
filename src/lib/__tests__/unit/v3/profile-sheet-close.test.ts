import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * La carte de profil en sheet a une flèche ← en haut à gauche qui la ferme (Fanny, 07/12, sur la beta : une
 * carte haute couvre tout l'écran, rien à toucher au-dessus d'elle pour la fermer ; à gauche, pas à droite où
 * est l'arobase de « Mentionner »).
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n')

describe('carte de profil en sheet : la flèche ← qui la ferme', () => {
  const sheet = read('src/components/v3/relations/ProfileSheet.tsx')

  it('la sheet commence par la flèche, qui ferme la carte, sauf sur une vue empilée (elle a la sienne)', () => {
    expect(sheet).toContain("{top ? null : <SheetCloseBack label={t('profile.back')} onClick={() => onOpenChange(false)} />}\n            {body}")
  })

  it('à gauche, une flèche, visible quand la carte défile, nommée pour les lecteurs d’écran', () => {
    const button = sheet.slice(sheet.indexOf('function SheetCloseBack'), sheet.indexOf('function SheetBackLink'))
    expect(button).toContain('className="sticky top-0 z-10 -mt-4 -ml-4 flex justify-start"')
    expect(button).toContain('<ArrowLeft')
    expect(button).not.toContain('<X ')
    expect(button).toContain('aria-label={label}')
  })

  it('le texte existe en français et en anglais', () => {
    expect(JSON.parse(read('messages/fr.json')).v3Relations.profile.back).toBe('Retour')
    expect(JSON.parse(read('messages/en.json')).v3Relations.profile.back).toBe('Back')
  })
})
