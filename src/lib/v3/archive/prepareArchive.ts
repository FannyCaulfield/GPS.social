import * as zip from '@zip.js/zip.js';
import { ClientError } from '@/lib/client-errors';
import { parseLinkedInConnectionsCsv, type LinkedInConnectionRecord } from '@/lib/linkedin_archive';
import { MAX_FILE_SIZE, mergePartFiles, normalizeFilePath, validateTwitterData, type ExtractedFile } from '@/lib/upload_utils';

/**
 * Lit, dans le navigateur, le fichier déposé sur /onboarding/upload-archive et décide de quel réseau il vient.
 * Rien n'est envoyé ici : le résultat dit à l'écran QUOI envoyer et OÙ.
 *
 * Formats reconnus, d'après le CONTENU et non ce que la personne dit avoir déposé :
 * - archive X (ZIP) : `data/follower.js` et/ou `data/following.js`, ou leurs versions découpées
 *   `data/follower-part<N>.js`. Envoyées telles quelles, en multipart, à /api/upload/large-files
 *   (même préparation que src/app/[locale]/upload/page.tsx, `processFiles`, sans son interface) ;
 * - archive LinkedIn (ZIP) ou `Connections.csv` seul : lignes lues ici, envoyées en JSON à
 *   /api/upload/linkedin-archive (même lecture que la page LinkedIn de la branche
 *   `enhancement/linkedin_network`).
 * Un ZIP qui contient les deux est traité comme une archive X : ce cas n'existe pas dans les exports.
 *
 * Toute erreur est une `ClientError` au code `ERR_CLIENT_*`.
 */

export type ArchiveNetwork = 'twitter' | 'linkedin';

export type PreparedArchive =
  | { network: 'twitter'; endpoint: '/api/upload/large-files'; body: FormData; counts: { follower: number; following: number } }
  | { network: 'linkedin'; endpoint: '/api/upload/linkedin-archive'; body: string; counts: { connections: number } };

/** Extensions proposées par le sélecteur de fichier. */
export const ARCHIVE_ACCEPT = '.zip,.csv';

// data/follower.js, data/following.js, data/follower-part1.js… Le préfixe avant `data/` est libre :
// certains outils de décompression / recompression ajoutent un dossier racine.
const TWITTER_ENTRY = /(?:^|\/)data\/(follower|following)(?:-part\d+)?\.js$/;
const LINKEDIN_ENTRY = /(?:^|\/)connections\.csv$/;

function isFileEntry(entry: zip.Entry): entry is zip.FileEntry {
  return !entry.directory;
}

export async function prepareArchive(file: File): Promise<PreparedArchive> {
  if (file.size > MAX_FILE_SIZE) throw new ClientError('ERR_CLIENT_FILE_TOO_LARGE');

  const name = file.name.toLowerCase();
  if (name.endsWith('.csv')) return prepareLinkedIn(await file.text());
  if (!name.endsWith('.zip')) throw new ClientError('ERR_CLIENT_FILE_UNSUPPORTED');

  const reader = new zip.ZipReader(new zip.BlobReader(file));
  try {
    let entries: zip.Entry[];
    try {
      entries = await reader.getEntries();
    } catch {
      // Extension .zip, mais pas un ZIP (ou un ZIP abîmé, ou chiffré).
      throw new ClientError('ERR_CLIENT_FILE_UNSUPPORTED');
    }
    const files = entries.filter(isFileEntry);

    const twitterEntries = files.filter((entry) => TWITTER_ENTRY.test(normalizeFilePath(entry.filename)));
    if (twitterEntries.length > 0) return await prepareTwitter(twitterEntries);

    const linkedinEntry = files.find((entry) => LINKEDIN_ENTRY.test(normalizeFilePath(entry.filename)));
    if (linkedinEntry) return prepareLinkedIn(String(await linkedinEntry.getData(new zip.TextWriter())));

    throw new ClientError('ERR_CLIENT_ARCHIVE_UNKNOWN');
  } finally {
    await reader.close().catch(() => undefined);
  }
}

/* ── X ───────────────────────────────────────────────────────────────────── */

async function prepareTwitter(entries: zip.FileEntry[]): Promise<PreparedArchive> {
  const extracted = await Promise.all(
    entries.map(async (entry): Promise<ExtractedFile & { type: 'follower' | 'following' }> => {
      const path = normalizeFilePath(entry.filename);
      const type = TWITTER_ENTRY.exec(path)![1] as 'follower' | 'following';
      const content = await entry.getData(new zip.Uint8ArrayWriter());
      return { name: path.split('/').pop() ?? path, content, type };
    }),
  );

  const body = new FormData();
  const counts = { follower: 0, following: 0 };

  for (const type of ['follower', 'following'] as const) {
    const parts = extracted.filter((file) => file.type === type);
    if (parts.length === 0) continue;

    let content: Uint8Array;
    try {
      // Un seul fichier : tel quel. Plusieurs parties : fusionnées en une `part0`.
      content = parts.length === 1 ? parts[0].content : mergePartFiles(parts, type).content;
    } catch {
      throw new ClientError('ERR_CLIENT_ARCHIVE_INVALID');
    }

    const text = new TextDecoder().decode(content);
    if (validateTwitterData(text, type) !== null) throw new ClientError('ERR_CLIENT_ARCHIVE_INVALID');

    counts[type] = (text.match(new RegExp(`"${type}"\\s*:`, 'g')) ?? []).length;
    const buffer = content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer;
    body.append('files', new Blob([buffer], { type: 'application/javascript' }), `${type}.js`);
  }

  return { network: 'twitter', endpoint: '/api/upload/large-files', body, counts };
}

/* ── LinkedIn ────────────────────────────────────────────────────────────── */

function prepareLinkedIn(csv: string): PreparedArchive {
  let records: LinkedInConnectionRecord[];
  try {
    records = parseLinkedInConnectionsCsv(csv);
  } catch {
    // Colonnes absentes, aucune ligne, URL de profil invalide.
    throw new ClientError('ERR_CLIENT_ARCHIVE_INVALID');
  }
  return {
    network: 'linkedin',
    endpoint: '/api/upload/linkedin-archive',
    body: JSON.stringify({ records }),
    counts: { connections: records.length },
  };
}
