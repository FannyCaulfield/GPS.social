import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSync, mockImport, mockFollow, mockUnfollow, mockFeed } = vi.hoisted(() => ({
  mockSync: vi.fn(),
  mockImport: vi.fn(),
  mockFollow: vi.fn(),
  mockUnfollow: vi.fn(),
  mockFeed: vi.fn(),
}))

vi.mock('@/lib/log_utils', () => ({ default: { logWarning: vi.fn(), logError: vi.fn(), logInfo: vi.fn() } }))
vi.mock('@/lib/services/networkSyncStatusService', () => ({ networkSyncStatusService: { getStatus: mockSync } }))
vi.mock('@/lib/services/importStatusService', () => ({ latestImportStatus: mockImport }))
vi.mock('@/lib/services/followJobService', () => ({ followJobService: { getStatus: mockFollow } }))
vi.mock('@/lib/services/unfollowJobService', () => ({ unfollowJobService: { getStatus: mockUnfollow } }))
vi.mock('@/lib/repositories/consent/pg-consent-repository', () => ({ pgConsentRepository: { getFeedConsentState: mockFeed } }))

import { appStatusService } from '@/lib/services/appStatusService'

describe('appStatusService.snapshot (charge, lot 3, piste 9)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSync.mockResolvedValue({ jobs: [{ id: 's1', provider: 'bluesky', done: true }], allDone: true, hasOnboarded: true })
    mockImport.mockImplementation(async (_userId: string, { jobType }: { jobType: string }) =>
      jobType === 'large_file_import' ? { jobId: 'i1', jobType, status: 'completed', createdAt: '2026-12-01T00:00:00.000Z' } : null,
    )
    mockFollow.mockResolvedValue(null)
    mockUnfollow.mockResolvedValue({ jobId: 'u1', state: 'done' })
    mockFeed.mockResolvedValue({ value: undefined, origin: undefined, seenAt: '2026-11-10T00:00:00.000Z' })
  })

  it('lit chaque partie une fois, sans repasser has_onboarded', async () => {
    const snapshot = await appStatusService.snapshot('user-1', true)
    expect(mockSync).toHaveBeenCalledWith('user-1', { hasOnboarded: true })
    expect(mockImport).toHaveBeenCalledTimes(2)
    expect(snapshot.syncJobs).toHaveLength(1)
    expect(snapshot.archiveJobs).toEqual({
      large_file_import: { jobId: 'i1', jobType: 'large_file_import', status: 'completed', createdAt: '2026-12-01T00:00:00.000Z' },
      linkedin_archive_import: null,
    })
    expect(snapshot.followJob).toBeNull()
    expect(snapshot.unfollowJob).toEqual({ jobId: 'u1', state: 'done' })
    expect(snapshot.feedConsent).toEqual({ seenAt: '2026-11-10T00:00:00.000Z' })
  })

  it('une partie illisible vaut undefined, les autres restent', async () => {
    mockFollow.mockRejectedValue(new Error('db down'))
    mockFeed.mockRejectedValue(new Error('db down'))
    const snapshot = await appStatusService.snapshot('user-1', true)
    expect(snapshot.followJob).toBeUndefined()
    expect(snapshot.feedConsent).toBeUndefined()
    expect(snapshot.unfollowJob).toEqual({ jobId: 'u1', state: 'done' })
  })

  it('rend des dates en chaînes (passage au client)', async () => {
    mockFollow.mockResolvedValue({ jobId: 'f1', state: 'running', finishedAt: new Date('2026-12-16T10:00:00.000Z') })
    const snapshot = await appStatusService.snapshot('user-1', true)
    expect(snapshot.followJob).toEqual({ jobId: 'f1', state: 'running', finishedAt: '2026-12-16T10:00:00.000Z' })
  })
})
