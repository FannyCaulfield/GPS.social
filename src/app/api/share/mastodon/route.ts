import { NextResponse } from "next/server";
import { z } from "zod";
import { withValidation } from "@/lib/validation/middleware";
import { AccountService } from "@/lib/services/accountService";
import { pgSocialAccountRepository } from "@/lib/repositories/auth/pg-social-account-repository";
import logger from '@/lib/log_utils';
import { readFileSync } from 'fs';
import { join } from 'path';
import { apiError, internalErrorResponse } from '@/lib/api-errors';
import { assertSafeInstanceUrl } from '@/lib/validation/mastodon-host';

// Les images que le front joint à un partage (src/lib/utils.ts, MigrationSuccessModal).
const SHAREABLE_IMAGES = ['/share_image.jpeg'] as const;

// Schéma de validation pour le partage sur Mastodon
const MastodonShareSchema = z.object({
  text: z.string().min(1, "Text can't be empty").max(500, "Text can't exceed 500 characters"),
  // Seulement une image de /public prévue pour le partage : le chemin est lu sur le disque puis
  // envoyé à l'instance de la personne, il ne doit jamais venir tel quel du client.
  imageUrl: z.enum(SHAREABLE_IMAGES).optional(),
  imageAlt: z.string().max(1500).optional() // Texte alternatif pour l'image
}).strict();

// Type pour les données validées
type MastodonShareRequest = z.infer<typeof MastodonShareSchema>;

const accountService = new AccountService();

async function mastodonShareHandler(req: Request, data: MastodonShareRequest, session: any) {
  try {
    const { text } = data;
    
    if (!session?.user?.id) {
      logger.logWarning('API', 'POST /api/share/mastodon', 'User not authenticated');
      return apiError(401, 'ERR_AUTH_REQUIRED', 'User not authenticated', { success: false });
    }

    // Récupérer le compte Mastodon
    const account = await accountService.getAccountByProviderAndUserId('mastodon', session.user.id);    
    if (!account || !account.access_token) {
      logger.logWarning('API', 'POST /api/share/mastodon', 'Not authorized to share on Mastodon', session.user.id);
      return apiError(401, 'ERR_AUTH_PROVIDER_MISSING', 'Not authorized to share on Mastodon', { success: false });
    }

    // Récupérer l'instance Mastodon de l'utilisateur
    const socialAccounts = await pgSocialAccountRepository.getSocialAccountsByUserId(session.user.id);
    const mastodonInstance = socialAccounts.find((socialAccount) => socialAccount.provider === 'mastodon')?.instance;
    if (!mastodonInstance) {
      logger.logWarning('API', 'POST /api/share/mastodon', 'No Mastodon instance found', session.user.id);
      return apiError(400, 'ERR_AUTH_PROVIDER_MISSING', 'No Mastodon instance configured', { success: false });
    }

    // Token is already decrypted by pgAccountRepository.getProviderAccount()
    const accessToken = account.access_token;

    try {
      // Les appels portent le jeton : garde d'adresses sur l'hôte, aucune redirection suivie.
      await assertSafeInstanceUrl(mastodonInstance);
      let mediaId: string | undefined;

      // Si une image est fournie, l'uploader d'abord
      if (data.imageUrl) {
        try {
          // Lire l'image depuis le filesystem (public folder)
          // En standalone mode, les fichiers publics sont dans /app/public
          const imagePath = data.imageUrl.startsWith('/') ? data.imageUrl.slice(1) : data.imageUrl;
          const publicDir = process.cwd();
          const fullPath = join(publicDir, 'public', imagePath);
          
          let imageBuffer: Buffer;
          let contentType = 'image/jpeg';
          
          try {
            imageBuffer = readFileSync(fullPath);
            // Déterminer le type MIME basé sur l'extension
            if (imagePath.endsWith('.png')) contentType = 'image/png';
            else if (imagePath.endsWith('.gif')) contentType = 'image/gif';
            else if (imagePath.endsWith('.webp')) contentType = 'image/webp';
          } catch (fsError) {
            // Fallback: essayer de fetch via HTTP si le fichier n'existe pas localement
            const baseUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';
            const imageFullUrl = `${baseUrl}${data.imageUrl.startsWith('/') ? '' : '/'}${data.imageUrl}`;
            
            const imageResponse = await fetch(imageFullUrl);
            if (!imageResponse.ok) {
              throw new Error(`Failed to fetch image: ${imageResponse.status}`);
            }
            
            const arrayBuffer = await imageResponse.arrayBuffer();
            imageBuffer = Buffer.from(arrayBuffer);
            contentType = imageResponse.headers.get('content-type') || 'image/jpeg';
          }
          
          // Créer un FormData pour l'upload
          const formData = new FormData();
          // Convert Buffer to Uint8Array for Blob compatibility
          const uint8Array = new Uint8Array(imageBuffer);
          const blob = new Blob([uint8Array], { type: contentType });
          
          // Déterminer l'extension du fichier
          const extension = contentType.split('/')[1] || 'jpg';
          formData.append('file', blob, `image.${extension}`);
          
          if (data.imageAlt) {
            formData.append('description', data.imageAlt);
          }
          
          // Uploader le média sur Mastodon
          const mediaResponse = await fetch(`${mastodonInstance}/api/v2/media`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${accessToken}`
            },
            body: formData,
            redirect: 'error',
          });
          
          if (!mediaResponse.ok) {
            const errorText = await mediaResponse.text();
            throw new Error(`Media upload failed: ${mediaResponse.status} - ${errorText}`);
          }
          
          const mediaData = await mediaResponse.json();
          mediaId = mediaData.id;
          
          logger.logInfo('API', 'POST /api/share/mastodon', 'Image uploaded successfully', session.user.id, {
            mediaId,
            mimeType: contentType
          });
        } catch (imageError) {
          const imgErr = imageError instanceof Error ? imageError : new Error(String(imageError));
          logger.logWarning('API', 'POST /api/share/mastodon', `Failed to upload image: ${imgErr.message}`, session.user.id);
          // Continuer sans l'image si l'upload échoue
        }
      }

      // Créer le post (status) sur Mastodon
      const statusFormData = new FormData();
      statusFormData.append('status', text);
      
      if (mediaId) {
        statusFormData.append('media_ids[]', mediaId);
      }
      
      const statusResponse = await fetch(`${mastodonInstance}/api/v1/statuses`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`
        },
        body: statusFormData,
        redirect: 'error',
      });
      
      if (!statusResponse.ok) {
        const errorText = await statusResponse.text();
        throw new Error(`Status creation failed: ${statusResponse.status} - ${errorText}`);
      }
      
      const statusData = await statusResponse.json();
      
      logger.logInfo('API', 'POST /api/share/mastodon', 'Post shared successfully on Mastodon', session.user.id, {
        statusId: statusData.id,
        url: statusData.url
      });
      
      return NextResponse.json({
        success: true,
        id: statusData.id,
        url: statusData.url
      });
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      logger.logError('API', 'POST /api/share/mastodon', err, session.user.id, {
        context: 'Mastodon post creation'
      });
      return internalErrorResponse(error, 'Failed to post on Mastodon', { success: false });
    }
  } catch (error) {
    const userId = session?.user?.id || 'unknown';
    const err = error instanceof Error ? error : new Error(String(error));

    logger.logError('API', 'POST /api/share/mastodon', err, userId, {
      context: 'Unexpected error in Mastodon share process'
    });
    return internalErrorResponse(error, 'Failed to share on Mastodon', { success: false });
  }
}

// Configuration du middleware de validation
export const POST = withValidation(
  MastodonShareSchema,
  mastodonShareHandler,
  {
    requireAuth: true,
    applySecurityChecks: true,
    skipRateLimit: false
  }
)
