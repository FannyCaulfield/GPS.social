import { describe, expect, it } from 'vitest'
import { z, ZodError } from 'zod'
import { LinkedInArchiveUploadSchema, MAX_LINKEDIN_RECORDS } from '@/lib/validation/linkedinArchiveSchema'
import { DEFAULT_MAX_COLLECTION_ITEMS, hasOversizedCollection, MAX_REPORTED_ZOD_ISSUES, zodErrorDetails } from '@/lib/validation/middleware'

/**
 * zod 3 et les listes géantes (GHSA-mrhx-c7xc-m3w5, corrigé en zod 4 seulement) : une liste trop
 * longue ou pleine de lignes fausses ne doit produire qu'une poignée d'erreurs, jamais une par ligne.
 */

function record(over: Record<string, unknown> = {}) {
  return {
    firstName: 'Ada',
    lastName: 'Lovelace',
    profileUrl: 'https://www.linkedin.com/in/ada-lovelace',
    profileUrlNormalized: 'linkedin.com/in/ada-lovelace',
    emailAddress: null,
    company: 'Analytical Engines',
    position: null,
    connectedOn: '2023-12-10',
    ...over,
  }
}

function issuesOf(input: unknown) {
  const result = LinkedInArchiveUploadSchema.safeParse(input)
  return result.success ? [] : result.error.issues
}

describe('LinkedInArchiveUploadSchema', () => {
  it('accepte des lignes valides et les rend telles quelles', () => {
    const records = [record(), record({ firstName: 'Alan', profileUrl: 'https://www.linkedin.com/in/alan-turing/' })]
    expect(LinkedInArchiveUploadSchema.parse({ records })).toEqual({ records })
  })

  it('refuse une liste vide', () => {
    expect(issuesOf({ records: [] }).map((issue) => issue.code)).toEqual(['too_small'])
  })

  it('refuse une liste trop longue sur son seul nombre de lignes, sans lire les lignes', () => {
    const issues = issuesOf({ records: Array.from({ length: MAX_LINKEDIN_RECORDS + 1 }, () => ({})) })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ code: 'too_big', path: ['records'] })
  })

  it('s’arrête à la première ligne fausse : quelques erreurs, avec son numéro', () => {
    const issues = issuesOf({ records: Array.from({ length: MAX_LINKEDIN_RECORDS }, () => ({})) })
    expect(issues.length).toBeGreaterThan(0)
    expect(issues.length).toBeLessThanOrEqual(5)
    expect(issues.every((issue) => issue.path[0] === 'records' && issue.path[1] === 0)).toBe(true)
  })

  it('situe une ligne fausse au milieu de lignes valides', () => {
    const issues = issuesOf({ records: [record(), record({ connectedOn: '10 Dec 2023' }), record()] })
    expect(issues).toHaveLength(1)
    expect(issues[0].path).toEqual(['records', 1, 'connectedOn'])
  })

  it('refuse ce qui n’est pas une liste', () => {
    expect(issuesOf({ records: 'x' }).map((issue) => issue.code)).toEqual(['invalid_type'])
  })
})

describe('zodErrorDetails (withValidation)', () => {
  it('ne garde que les premières erreurs et dit combien il y en avait', () => {
    const result = z.array(z.string()).safeParse(Array.from({ length: 1000 }, () => 1))
    expect(result.success).toBe(false)
    const details = zodErrorDetails((result as { error: ZodError }).error)
    expect(details.name).toBe('ZodError')
    expect(details.issueCount).toBe(1000)
    expect(details.issues).toHaveLength(MAX_REPORTED_ZOD_ISSUES)
    expect(details.issues[0].path).toEqual([0])
  })
})

describe('hasOversizedCollection (withValidation, avant zod)', () => {
  it('laisse passer les plus longues listes légitimes', () => {
    expect(hasOversizedCollection({ rows: Array.from({ length: 5000 }, () => ({ a: 1 })) }, DEFAULT_MAX_COLLECTION_ITEMS)).toBe(false)
    expect(hasOversizedCollection({ records: Array.from({ length: 100000 }, () => ({})) }, MAX_LINKEDIN_RECORDS)).toBe(false)
  })

  it('repère une liste trop longue, même enfouie', () => {
    expect(hasOversizedCollection({ identityIds: Array.from({ length: DEFAULT_MAX_COLLECTION_ITEMS + 1 }, () => 1) }, DEFAULT_MAX_COLLECTION_ITEMS)).toBe(true)
    expect(hasOversizedCollection({ a: { b: [{ c: Array.from({ length: 11 }, () => 0) }] } }, 10)).toBe(true)
  })

  it('repère un objet aux clés trop nombreuses', () => {
    const changes = Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`k${index}`, index]))
    expect(hasOversizedCollection({ changes }, 10)).toBe(true)
  })

  it('ignore les valeurs simples', () => {
    expect(hasOversizedCollection('x'.repeat(100), 10)).toBe(false)
    expect(hasOversizedCollection(null, 10)).toBe(false)
  })
})
