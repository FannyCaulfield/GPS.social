import { describe, expect, it } from 'vitest'
import { importJobProgress } from '@/hooks/useArchiveImportProgress'

/** Page d'import : un job d'archive (GET /api/import-status, SSE importJob) ramené à une barre. */

describe('importJobProgress', () => {
  it('en cours : traités / total, pourcentage du worker', () => {
    expect(importJobProgress({ jobId: 'j1', status: 'processing', stats: { total: 34567, processed: 1223, progress: 3 } })).toEqual({
      state: 'running',
      fetched: 1223,
      percent: 3,
      expected: 34567,
      jobKey: 'import:j1',
    })
  })

  it('sans pourcentage du worker : calculé, plafonné à 99', () => {
    expect(importJobProgress({ jobId: 'j1', status: 'processing', stats: { total: 200, processed: 50 } })).toMatchObject({ percent: 25 })
    expect(importJobProgress({ jobId: 'j1', status: 'processing', stats: { total: 200, processed: 200 } })).toMatchObject({ percent: 99 })
  })

  it('en attente, rien de connu : barre au temps', () => {
    expect(importJobProgress({ jobId: 'j1', status: 'pending', stats: { total: 0, processed: 0 } })).toEqual({
      state: 'running',
      fetched: 0,
      percent: null,
      expected: null,
      jobKey: 'import:j1',
    })
  })

  it('terminé et échoué', () => {
    expect(importJobProgress({ jobId: 'j1', status: 'completed', stats: { total: 10, processed: 10 } })).toEqual({
      state: 'done',
      fetched: 10,
      expected: 10,
      jobKey: 'import:j1',
    })
    expect(importJobProgress({ jobId: 'j1', status: 'failed' })).toEqual({ state: 'error', code: 'ERR_JOB_FAILED', jobKey: 'import:j1' })
  })

  it('le jobKey d’une archive ne peut pas croiser celui d’un sync', () => {
    expect(importJobProgress({ jobId: '42', status: 'pending' })).toMatchObject({ jobKey: 'import:42' })
  })
})
