import { beforeAll, describe, expect, it } from 'vitest'
import * as zip from '@zip.js/zip.js'
import { ClientError } from '@/lib/client-errors'
import { prepareArchive } from '@/lib/v3/archive/prepareArchive'

/**
 * Détection du réseau d'une archive d'après son contenu, et erreurs front `ERR_CLIENT_*`.
 * Les ZIP sont construits pour de vrai avec zip.js (sans web worker, absent de Node).
 */

beforeAll(() => {
  zip.configure({ useWebWorkers: false })
})

async function makeZip(files: Record<string, string>, name = 'archive.zip'): Promise<File> {
  const writer = new zip.ZipWriter(new zip.BlobWriter('application/zip'))
  for (const [path, content] of Object.entries(files)) {
    await writer.add(path, new zip.TextReader(content))
  }
  const blob = await writer.close()
  return new File([blob], name, { type: 'application/zip' })
}

const followers = 'window.YTD.follower.part0 = [{"follower":{"accountId":"1","userLink":"https://twitter.com/intent/user?user_id=1"}},{"follower":{"accountId":"2","userLink":"x"}}]'
const followings = 'window.YTD.following.part0 = [{"following":{"accountId":"3","userLink":"x"}}]'
const connectionsCsv = [
  'Notes:',
  '"When exporting your connection data, you may notice…"',
  '',
  'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
  'Ada,Lovelace,https://www.linkedin.com/in/ada-lovelace,,Analytical Engines,Engineer,10 Dec 2023',
  'Alan,Turing,https://www.linkedin.com/in/alan-turing/,,,,',
].join('\n')

async function codeOf(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return error instanceof ClientError ? error.code : `not a ClientError: ${String(error)}`
  }
  return 'resolved'
}

describe('prepareArchive — archive X', () => {
  it('reconnaît data/follower.js + data/following.js et prépare le multipart de large-files', async () => {
    const archive = await prepareArchive(
      await makeZip({ 'data/follower.js': followers, 'data/following.js': followings, 'data/tweets.js': 'x' }),
    )
    expect(archive.network).toBe('twitter')
    expect(archive.endpoint).toBe('/api/upload/large-files')
    if (archive.network !== 'twitter') return
    expect(archive.counts).toEqual({ follower: 2, following: 1 })
    const files = archive.body.getAll('files') as File[]
    expect(files.map((file) => file.name).sort()).toEqual(['follower.js', 'following.js'])
  })

  it('accepte un dossier racine ajouté par une recompression', async () => {
    const archive = await prepareArchive(await makeZip({ 'twitter-2026/data/follower.js': followers }))
    expect(archive.network).toBe('twitter')
  })

  it('fusionne les parties découpées', async () => {
    const archive = await prepareArchive(
      await makeZip({
        'data/follower-part1.js': 'window.YTD.follower.part1 = [{"follower":{"accountId":"9","userLink":"x"}}]',
        'data/follower.js': followers,
      }),
    )
    if (archive.network !== 'twitter') throw new Error('attendu : twitter')
    expect(archive.counts.follower).toBe(3)
    const [merged] = archive.body.getAll('files') as File[]
    expect(await merged.text()).toMatch(/^window\.YTD\.follower\.part0 = \[/)
  })

  it('contenu sans le préfixe window.YTD → ERR_CLIENT_ARCHIVE_INVALID', async () => {
    expect(await codeOf(prepareArchive(await makeZip({ 'data/follower.js': '[{"follower":{}}]' })))).toBe(
      'ERR_CLIENT_ARCHIVE_INVALID',
    )
  })
})

describe('prepareArchive — archive LinkedIn', () => {
  it('reconnaît Connections.csv dans un ZIP et prépare le JSON de linkedin-archive', async () => {
    const archive = await prepareArchive(await makeZip({ 'Connections.csv': connectionsCsv, 'Profile.csv': 'x' }))
    expect(archive.network).toBe('linkedin')
    expect(archive.endpoint).toBe('/api/upload/linkedin-archive')
    if (archive.network !== 'linkedin') return
    expect(archive.counts.connections).toBe(2)
    const { records } = JSON.parse(archive.body)
    expect(records[0]).toMatchObject({ firstName: 'Ada', profileUrlNormalized: 'ada-lovelace', connectedOn: '2023-12-10' })
  })

  it('accepte Connections.csv seul', async () => {
    const archive = await prepareArchive(new File([connectionsCsv], 'Connections.csv', { type: 'text/csv' }))
    expect(archive.network).toBe('linkedin')
  })

  it('CSV sans les colonnes attendues → ERR_CLIENT_ARCHIVE_INVALID', async () => {
    const file = new File(['a,b,c\n1,2,3'], 'Connections.csv', { type: 'text/csv' })
    expect(await codeOf(prepareArchive(file))).toBe('ERR_CLIENT_ARCHIVE_INVALID')
  })
})

describe('prepareArchive — fichiers refusés', () => {
  it('ZIP sans fichier connu → ERR_CLIENT_ARCHIVE_UNKNOWN', async () => {
    expect(await codeOf(prepareArchive(await makeZip({ 'photos/a.txt': 'x' })))).toBe('ERR_CLIENT_ARCHIVE_UNKNOWN')
  })

  it('extension .zip mais pas un ZIP → ERR_CLIENT_FILE_UNSUPPORTED', async () => {
    const file = new File(['pas un zip'], 'archive.zip', { type: 'application/zip' })
    expect(await codeOf(prepareArchive(file))).toBe('ERR_CLIENT_FILE_UNSUPPORTED')
  })

  it('autre extension → ERR_CLIENT_FILE_UNSUPPORTED', async () => {
    const file = new File(['x'], 'follower.js', { type: 'text/javascript' })
    expect(await codeOf(prepareArchive(file))).toBe('ERR_CLIENT_FILE_UNSUPPORTED')
  })

  it('au-dessus de 1 Go → ERR_CLIENT_FILE_TOO_LARGE, sans lecture', async () => {
    const file = new File(['x'], 'archive.zip')
    Object.defineProperty(file, 'size', { value: 1000 * 1024 * 1024 + 1 })
    expect(await codeOf(prepareArchive(file))).toBe('ERR_CLIENT_FILE_TOO_LARGE')
  })
})
