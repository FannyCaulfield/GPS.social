import { NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import logger from '@/lib/log_utils';
import { withValidation } from '@/lib/validation/middleware';
import { z } from 'zod';
import { MAX_UPLOAD_FILE_SIZE } from '@/lib/security-utils';
import { checkTwitterArchive, twitterArchiveFileType, type TwitterArchiveType } from '@/lib/twitter_archive';
import { redis } from '@/lib/redis';
import { pgImportJobsRepository } from '@/lib/repositories/jobs/pg-import-jobs-repository'
import { apiError, internalErrorResponse } from '@/lib/api-errors';

// Répertoire temporaire pour les uploads - doit être accessible aux workers
const TEMP_UPLOAD_DIR = process.env.TEMP_UPLOAD_DIR || '/app/tmp';

// Schéma Zod pour la validation des fichiers
// Comme les fichiers sont traités via FormData et non JSON,
// nous utilisons un schéma vide pour la validation du body
const LargeFilesUploadSchema = z.object({});

// Au plus deux fichiers (follower.js, following.js) d'au plus MAX_UPLOAD_FILE_SIZE chacun, plus la
// marge du multipart. Vérifié sur Content-Length par withValidation AVANT de lire le corps.
const MAX_FILES = 2;
const MAX_BODY_BYTES = MAX_FILES * MAX_UPLOAD_FILE_SIZE + 1024 * 1024;

// Types MIME acceptés (le navigateur envoie application/javascript ; vide = non renseigné).
const ACCEPTED_MIME_TYPES = new Set(['', 'application/javascript', 'text/javascript', 'application/json']);

// Une archive se lit en mémoire en entier (jusqu'à environ 1 Go par fichier, deux fichiers). La
// garde par job (`hasActiveJob`) ne voit rien tant que le job n'est pas créé, à la fin : deux envois
// lancés ensemble par la même personne passaient tous les deux. L'app tourne en un seul processus :
// une personne n'envoie qu'une archive à la fois (400 ERR_UPLOAD_JOB_IN_PROGRESS), et tout le monde
// confondu, pas plus de MAX_CONCURRENT_UPLOADS en même temps (503 ERR_SRV_UNAVAILABLE, à réessayer).
// Un envoi refusé n'est pas lu.
export const MAX_CONCURRENT_UPLOADS = 2;
const uploadsInFlight = new Set<string>();

async function ensureUserTempDir(userId: string) {
  const userDir = join(TEMP_UPLOAD_DIR, userId);
  await mkdir(userDir, { recursive: true });
  return userDir;
}

async function largeFilesUploadHandler(request: Request, _validatedData: z.infer<typeof LargeFilesUploadSchema>, session: any) {
  try {
    // Le middleware withValidation a déjà vérifié l'authentification
    const user = session.user;
    if (!user) {
      logger.logError( 'API', 'POST /api/upload/large-files', 'Unauthorized access attempt', 'unknown');
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized');
    }

    // Garde : une archive X déjà importée, et non plus `has_onboarded` (décidé le 21/09/2026). Un
    // sync Mastodon ou Bluesky pose `has_onboarded` ; la personne doit pouvoir importer son archive
    // X ensuite, depuis la page d'upload du parcours v3. Le code reste ERR_UPLOAD_ALREADY_ONBOARDED
    // (stable, lu par le front) ; son sens est désormais « archive déjà importée ».
    let alreadyImported = false
    try {
      alreadyImported = await pgImportJobsRepository.hasCompletedArchiveImport(user.id)
    } catch (err) {
      return internalErrorResponse(err, 'Failed to verify previous imports')
    }
    if (alreadyImported) {
      logger.logError('API', 'POST /api/upload/large-files', 'Archive already imported', user.id);
      return apiError(403, 'ERR_UPLOAD_ALREADY_ONBOARDED', 'An archive has already been imported for this user');
    }

    // 2. Un import d'archive X déjà en cours ? (par type : une archive LinkedIn peut tourner en même temps)
    let hasActive = false
    try {
      hasActive = await pgImportJobsRepository.hasActiveJob(user.id, 'large_file_import')
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err))
      logger.logError('API', 'POST /api/upload/large-files', e, user.id, { context: 'Checking existing jobs' })
      return internalErrorResponse(err, 'Failed to verify existing jobs')
    }

    if (hasActive) {
      logger.logError('API', 'POST /api/upload/large-files', 'User has pending or processing jobs', user.id);
      return apiError(400, 'ERR_UPLOAD_JOB_IN_PROGRESS', 'You already have a file upload in progress');
    }

    // Un multipart mal formé fait lever `formData()` : c'est la requête qui est en cause, pas nous.
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch (formError) {
      logger.logError('API', 'POST /api/upload/large-files', 'Unreadable form data', user.id, {
        error: formError instanceof Error ? formError.message : String(formError),
      });
      return apiError(400, 'ERR_UPLOAD_INVALID_FORMAT', 'Unreadable form data');
    }
    if (!formData)
    {
      logger.logError('API', 'POST /api/upload/large-files', 'No form data provided in request', user.id);
      return apiError(400, 'ERR_UPLOAD_NO_FILE', 'No form data provided');
    }
    const files = formData.getAll('files');

    if (!files.length) {
      logger.logError('API', 'POST /api/upload/large-files', 'No files provided in request', user.id);
      return apiError(400, 'ERR_UPLOAD_NO_FILE', 'No files provided');
    }
    if (files.length > MAX_FILES) {
      logger.logError('API', 'POST /api/upload/large-files', `Too many files: ${files.length}`, user.id);
      return apiError(400, 'ERR_UPLOAD_INVALID_FORMAT', 'Too many files');
    }

    // Contrôle de structure de CHAQUE fichier avant d'en écrire un seul (voir src/lib/twitter_archive.ts).
    // Plus de filtres génériques (XSS, SQL, motifs JS) : l'archive n'est jamais exécutée, et leurs
    // regex bloquaient le processus sur un gros contenu.
    const accepted: { type: TwitterArchiveType; content: string }[] = [];
    for (const fileEntry of files) {
      if (!(fileEntry instanceof File)) {
        logger.logError('API', 'POST /api/upload/large-files', 'Invalid file object', user.id);
        return apiError(400, 'ERR_UPLOAD_INVALID_FORMAT', 'Invalid file format');
      }
      const file = fileEntry;

      // M6 : `file.size` se lit sans matérialiser le contenu.
      if (file.size > MAX_UPLOAD_FILE_SIZE) {
        logger.logError('Security', 'File rejected before read (too large)', `${file.size} bytes`, user.id, {
          fileName: file.name,
          fileSize: file.size,
        });
        return apiError(400, 'ERR_UPLOAD_TOO_LARGE', 'File too large (max 1GB)');
      }

      const type = twitterArchiveFileType(file.name);
      if (!type || !ACCEPTED_MIME_TYPES.has(file.type) || accepted.some((a) => a.type === type)) {
        logger.logError('API', 'POST /api/upload/large-files', 'Unexpected file name, type or duplicate', user.id, {
          fileName: file.name,
          fileType: file.type,
        });
        return apiError(400, 'ERR_UPLOAD_INVALID_FORMAT', 'Expected follower.js and/or following.js');
      }

      // Une seule copie en texte : la même chaîne sert au contrôle et à l'écriture.
      const content = await file.text();
      const check = checkTwitterArchive(content, type);
      if (!check.ok) {
        logger.logError('Security', 'Twitter archive rejected', check.reason, user.id, {
          fileName: file.name,
          fileSize: file.size,
        });
        return apiError(400, 'ERR_UPLOAD_INVALID_FORMAT', `Invalid ${type}.js`);
      }
      accepted.push({ type, content });
    }

    // Créer le dossier temporaire pour l'utilisateur
    const userDir = await ensureUserTempDir(user.id);

    // Sauvegarder les fichiers
    const savedFilePaths = [];
    for (const { type, content } of accepted) {
      const filePath = join(userDir, `${type}.js`);
      try {
        await writeFile(filePath, content, 'utf8');
        savedFilePaths.push(filePath);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        logger.logError('API', 'POST /api/upload/large-files', err, user.id, {
          context: `Saving file ${type}.js`
        });
        return internalErrorResponse(error, 'Failed to save uploaded file');
      }
    }

    // Vérifier que nous avons bien sauvegardé des fichiers
    if (savedFilePaths.length === 0) {
      logger.logError('API', 'POST /api/upload/large-files', 'No files were successfully saved', user.id);
      return apiError(500, 'ERR_SRV_INTERNAL', 'Failed to save any uploaded files');
    }

    // Créer le job pour le traitement asynchrone
    let job
    try {
      job = await pgImportJobsRepository.createJob({
        userId: user.id,
        status: 'pending',
        totalItems: 0,
        jobType: 'large_file_import',
        filePaths: savedFilePaths,
      })
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err))
      logger.logError('API', 'POST /api/upload/large-files', e, user.id, { context: 'Creating import job' })
      return internalErrorResponse(err, 'Failed to create processing job')
    }

    // Ajouter le job à la queue Redis pour traitement immédiat
    const redisSuccess = await redis.enqueueJob({
      id: job.id,
      user_id: job.user_id,
      status: job.status,
      total_items: job.total_items || 0,
      job_type: job.job_type,
      file_paths: job.file_paths || [],
      stats: job.stats,
      created_at: job.created_at,
      updated_at: job.updated_at
    });

    if (!redisSuccess) {
      // Si Redis échoue, le job reste dans Supabase et sera traité par le système de synchronisation
      logger.logError('API', 'POST /api/upload/large-files', 'Failed to enqueue job to Redis, will be processed via sync', user.id, {
        jobId: job.id,
        context: 'Redis enqueue failed - fallback to sync'
      });
    }

    return NextResponse.json({ 
      jobId: job.id,
      message: 'Files uploaded successfully and queued for processing'
    });

  } catch (error) {
    // En cas d'erreur, essayer de récupérer l'ID utilisateur si possible
    const userId = session?.user?.id || 'unknown';
    const err = error instanceof Error ? error : new Error(String(error));
    logger.logError('API', 'POST /api/upload/large-files', err, userId, {
      context: 'Processing upload'
    });
    return internalErrorResponse(error, 'Failed to process upload');
  }
}

async function guardedUploadHandler(request: Request, validatedData: z.infer<typeof LargeFilesUploadSchema>, session: any) {
  const userId: string | undefined = session?.user?.id;
  if (!userId) return largeFilesUploadHandler(request, validatedData, session);

  if (uploadsInFlight.has(userId)) {
    logger.logWarning('API', 'POST /api/upload/large-files', 'Upload already in flight for this user', userId);
    return apiError(400, 'ERR_UPLOAD_JOB_IN_PROGRESS', 'You already have a file upload in progress');
  }
  if (uploadsInFlight.size >= MAX_CONCURRENT_UPLOADS) {
    logger.logWarning('API', 'POST /api/upload/large-files', 'Too many uploads in flight', userId, { inFlight: uploadsInFlight.size });
    return apiError(503, 'ERR_SRV_UNAVAILABLE', 'Too many uploads in progress, retry in a moment');
  }

  uploadsInFlight.add(userId);
  try {
    return await largeFilesUploadHandler(request, validatedData, session);
  } finally {
    uploadsInFlight.delete(userId);
  }
}

export const POST = withValidation(
  LargeFilesUploadSchema,
  guardedUploadHandler,
  {
    requireAuth: true,
    applySecurityChecks: true,
    expectedContentType: 'multipart/form-data',
    skipRateLimit: false,
    maxUploadBytes: MAX_BODY_BYTES,
  }
);