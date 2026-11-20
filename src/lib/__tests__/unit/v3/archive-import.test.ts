import { describe, expect, it } from 'vitest'
import {
  archiveCanImport,
  archivePagePath,
  archiveReturnPath,
  archiveStatus,
  archivesToOffer,
  parseArchiveFrom,
  parseArchiveNetwork,
  type ArchiveImportState,
} from '@/lib/v3/archiveImport'
import { appSyncSheetState, isArchiveProvider, nextTrackedIds, type AppSyncJob } from '@/lib/v3/appSyncSheet'

/** Archive X ou LinkedIn d'un membre déjà inscrit (04/11) — règles pures. */

const archive = (network: ArchiveImportState['network'], state: string): ArchiveImportState => ({ network, progress: { state } })

describe('état d’une archive', () => {
  it('jamais importée, en cours, importée, en échec', () => {
    expect(archiveStatus([], 'twitter')).toBe('none')
    expect(archiveStatus([archive('twitter', 'running')], 'twitter')).toBe('running')
    expect(archiveStatus([archive('twitter', 'done')], 'twitter')).toBe('imported')
    expect(archiveStatus([archive('linkedin', 'error')], 'linkedin')).toBe('failed')
  })

  it('le bandeau de Relations propose ce qui n’est ni importé ni en cours', () => {
    expect(archivesToOffer([])).toEqual(['twitter', 'linkedin'])
    expect(archivesToOffer([archive('twitter', 'done')])).toEqual(['linkedin'])
    expect(archivesToOffer([archive('twitter', 'running'), archive('linkedin', 'error')])).toEqual(['linkedin'])
    expect(archivesToOffer([archive('twitter', 'done'), archive('linkedin', 'done')])).toEqual([])
  })

  it('X : une seule archive ; LinkedIn se réimporte ; jamais pendant un import', () => {
    expect(archiveCanImport('twitter', 'imported')).toBe(false)
    expect(archiveCanImport('linkedin', 'imported')).toBe(true)
    expect(archiveCanImport('twitter', 'running')).toBe(false)
    expect(archiveCanImport('twitter', 'failed')).toBe(true)
  })
})

describe('écran de dépôt des Réglages', () => {
  it('chemin, réseau et retour', () => {
    expect(archivePagePath('twitter', 'settings')).toBe('/app/settings/archive?network=twitter')
    expect(archivePagePath(null, 'relations')).toBe('/app/settings/archive?from=relations')
    expect(archivePagePath('linkedin', 'relations')).toBe('/app/settings/archive?network=linkedin&from=relations')
    expect(parseArchiveNetwork('linkedin')).toBe('linkedin')
    expect(parseArchiveNetwork('bluesky')).toBeNull()
    expect(parseArchiveFrom('relations')).toBe('relations')
    expect(parseArchiveFrom(undefined)).toBe('settings')
    expect(archiveReturnPath('relations')).toBe('/app/network')
    expect(archiveReturnPath('settings')).toBe('/app/settings')
  })
})

describe('le bandeau du haut suit l’archive déposée depuis l’app', () => {
  const job = (status: 'running' | 'success' | 'failed'): AppSyncJob => ({
    id: 'import:7',
    provider: 'twitter',
    createdAt: '2026-11-04T10:00:30Z',
    done: status !== 'running',
    failed: status === 'failed',
    code: status === 'failed' ? 'ERR_JOB_FAILED' : null,
  })
  const watch = { provider: 'twitter' as const, network: 'twitter' as const, since: Date.parse('2026-11-04T10:00:00Z'), at: Date.parse('2026-11-04T10:00:31Z') }

  it('en cours, puis fini ; une archive est relancée en la redéposant', () => {
    let tracked = nextTrackedIds([job('running')], { tracked: [], seen: [], watch })
    expect(appSyncSheetState([job('running')], tracked, null).kind).toBe('running')
    tracked = nextTrackedIds([job('failed')], { tracked, seen: [], watch })
    expect(appSyncSheetState([job('failed')], tracked, null)).toMatchObject({ kind: 'finished', failed: [{ provider: 'twitter' }] })
    expect(isArchiveProvider('twitter')).toBe(true)
    expect(isArchiveProvider('bluesky')).toBe(false)
  })
})
