import { NextResponse } from 'next/server';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import logger from '@/lib/log_utils';
import { withValidation } from '@/lib/validation/middleware';
import { pgImportJobsRepository } from '@/lib/repositories/jobs/pg-import-jobs-repository';
import { redis } from '@/lib/redis';
import { normalizeLinkedInProfileUrl } from '@/lib/linkedin_archive';
import { apiError, internalErrorResponse } from '@/lib/api-errors';
import type { z } from 'zod';
import { LinkedInArchiveUploadSchema, MAX_LINKEDIN_RECORDS } from '@/lib/validation/linkedinArchiveSchema';

/**
 * POST /api/upload/linkedin-archive — dépôt des relations d'une archive LinkedIn.
 *
 * Repris de la branche `enhancement/linkedin_network` (commit da73bdb5), passé à la convention
 * `{ error, code }`. Le navigateur lit `Connections.csv` et envoie les lignes en JSON ; la route
 * les renormalise, les écrit dans un fichier et crée un job `linkedin_archive_import`, traité par
 * le worker (openportability-worker, src/import/jobProcessor.ts).
 *
 * Prérequis base : la migration 035 élargit la contrainte `import_jobs_job_type_check` à
 * `linkedin_archive_import`. Sans elle, la création du job échoue (500 ERR_SRV_INTERNAL).
 *
 * Pas de garde « archive déjà importée » ici, contrairement à /api/upload/large-files : la branche
 * d'origine n'en avait pas. (`has_onboarded` ne garde plus aucun import depuis le 21/09/2026.)
 */

const TEMP_UPLOAD_DIR = process.env.TEMP_UPLOAD_DIR || '/app/tmp';

// Plafond du corps JSON, vérifié sur Content-Length par withValidation AVANT de le lire. Une ligne
// de Connections.csv fait ~250 octets en JSON ; LinkedIn plafonne à 30 000 relations (~8 Mo).
// 50 Mio laissent de la marge et tiennent les 100 000 lignes du schéma.
const MAX_BODY_BYTES = 50 * 1024 * 1024;

async function ensureUserTempDir(userId: string) {
  const userDir = join(TEMP_UPLOAD_DIR, userId);
  await mkdir(userDir, { recursive: true });
  return userDir;
}

function buildLinkedInArchiveFileName(userId: string) {
  return `file-${userId}-${Date.now()}.json`;
}

async function linkedinArchiveUploadHandler(
  _request: Request,
  validatedData: z.infer<typeof LinkedInArchiveUploadSchema>,
  session: any,
) {
  const user = session?.user;
  if (!user?.id) {
    return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized');
  }

  try {
    const hasActive = await pgImportJobsRepository.hasActiveJob(user.id, 'linkedin_archive_import');
    if (hasActive) {
      logger.logError('API', 'POST /api/upload/linkedin-archive', 'User has pending or processing jobs', user.id);
      return apiError(400, 'ERR_UPLOAD_JOB_IN_PROGRESS', 'You already have a file upload in progress');
    }

    // Une URL qui n'est pas un profil LinkedIn fait lever la normalisation : c'est le contenu
    // envoyé qui est en cause, pas nous.
    let normalizedRecords;
    try {
      normalizedRecords = validatedData.records.map((record) => ({
        ...record,
        profileUrl: record.profileUrl.trim(),
        profileUrlNormalized: normalizeLinkedInProfileUrl(record.profileUrl),
        firstName: record.firstName.trim(),
        lastName: record.lastName.trim(),
        company: record.company?.trim() || null,
        position: record.position?.trim() || null,
        emailAddress: record.emailAddress?.trim() || null,
      }));
    } catch (normalizeError) {
      logger.logError('API', 'POST /api/upload/linkedin-archive', 'Invalid LinkedIn profile URL in records', user.id, {
        error: normalizeError instanceof Error ? normalizeError.message : String(normalizeError),
      });
      return apiError(400, 'ERR_UPLOAD_INVALID_FORMAT', 'Invalid LinkedIn profile URL');
    }

    const deduped = new Map<string, (typeof normalizedRecords)[number]>();
    for (const record of normalizedRecords) {
      deduped.set(record.profileUrlNormalized, record);
    }

    const userDir = await ensureUserTempDir(user.id);
    const filePath = join(userDir, buildLinkedInArchiveFileName(user.id));
    await writeFile(filePath, JSON.stringify(Array.from(deduped.values())), 'utf8');

    const job = await pgImportJobsRepository.createJob({
      userId: user.id,
      status: 'pending',
      totalItems: deduped.size,
      jobType: 'linkedin_archive_import',
      filePaths: [filePath],
      stats: {
        total: deduped.size,
        followers: 0,
        following: deduped.size,
        processed: 0,
      },
    });

    const redisSuccess = await redis.enqueueJob({
      id: job.id,
      user_id: job.user_id,
      status: job.status,
      total_items: job.total_items || 0,
      job_type: job.job_type,
      file_paths: job.file_paths || [],
      stats: job.stats,
      created_at: job.created_at,
      updated_at: job.updated_at,
    });

    if (!redisSuccess) {
      // Comme large-files : le job reste en base et sera repris par la synchronisation.
      logger.logError('API', 'POST /api/upload/linkedin-archive', 'Failed to enqueue job to Redis, will be processed via sync', user.id, {
        jobId: job.id,
      });
    }

    return NextResponse.json({ jobId: job.id, message: 'LinkedIn archive queued successfully' });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    logger.logError('API', 'POST /api/upload/linkedin-archive', err, user.id, { context: 'Processing LinkedIn archive upload' });
    return internalErrorResponse(error, 'Failed to process LinkedIn archive upload');
  }
}

export const POST = withValidation(LinkedInArchiveUploadSchema, linkedinArchiveUploadHandler, {
  requireAuth: true,
  // Jusqu'à 100 000 relations (le défaut de withValidation est de 10 000) ; le schéma compte les
  // lignes avant de les lire et s'arrête à la première fausse.
  maxCollectionItems: MAX_LINKEDIN_RECORDS,
  applySecurityChecks: true,
  // `records` hors de la détection SQL/XSS générique (21/09/2026) : sur du texte libre — noms,
  // entreprises, postes — ses motifs regex produisaient des faux positifs (« SAYEGH ... »,
  // « Un peu en retrait.... » → « SQL Example ») et UNE ligne suffisait à refuser toute l'archive
  // (400 ERR_SRV_SECURITY_REJECTED). Ce contrôle n'est pas la protection : le schéma zod borne
  // chaque champ (longueur, URL de profil, e-mail, date), la route renormalise les URL, et le worker
  // n'insère ces valeurs que par COPY … FROM STDIN en CSV échappé, jamais dans le texte SQL
  // (openportability-worker, src/import/jobProcessor.ts). À l'affichage, React échappe.
  excludeFromSecurityChecks: ['records'],
  expectedContentType: 'application/json',
  skipRateLimit: false,
  maxUploadBytes: MAX_BODY_BYTES,
});
