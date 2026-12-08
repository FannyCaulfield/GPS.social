import { NextRequest, NextResponse } from 'next/server';
import { UserService } from '@/lib/services/userServices';
import logger from '@/lib/log_utils';
import { validateEmail } from '@/lib/security-utils';
import { withValidation } from '@/lib/validation/middleware';
import { 
  NewsletterRequestSchema, 
  ConsentTypeSchema, 
  type ConsentOrigin,
  type NewsletterRequest 
} from '@/lib/validation/schemas';
import { escapeSqlString, escapeHtml } from '@/lib/security-utils';
import { z } from 'zod';
import { apiError, internalErrorResponse } from '@/lib/api-errors';
import { clientIp, UNKNOWN_CLIENT_IP } from '@/lib/clientIp';
import { hasPendingTransferChoices } from '@/lib/services/accountTransferPending';

/** Le réseau qu'exige chaque consentement aux messages privés du bot. */
const DM_CONSENT_NETWORK: Record<string, 'bluesky' | 'mastodon' | undefined> = {
  bluesky_dm: 'bluesky',
  mastodon_dm: 'mastodon',
};

// Schéma vide pour les requêtes GET qui n'ont pas de body
const EmptySchema = z.object({}).strict();
type EmptyRequest = Record<string, never>;

/**
 * Gestionnaire GET pour récupérer les préférences newsletter et les consentements actifs d'un utilisateur
 */
async function newsletterConsentsHandler(
  request: NextRequest, 
  _data: EmptyRequest, 
  session: any
) {
  try {
    const userService = new UserService();
    
    // Les consentements actifs, plus l'état du consentement `feed` (F13) : l'origine de la ligne
    // active et la date de « sheet vue » (absents sans ligne / sans sheet vue).
    const [consents, feedState] = await Promise.all([
      userService.getUserActiveConsents(session.user.id),
      userService.getFeedConsentState(session.user.id)
    ]);
    
    // Retourner uniquement les consentements et l'email
    const response: Record<string, unknown> = {
      email: session.user?.email,
      ...consents
    };
    if (feedState.origin !== undefined) response.feedOrigin = feedState.origin;
    if (feedState.seenAt !== null) response.feedSeenAt = feedState.seenAt;
    
    return NextResponse.json(response);
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'GET /api/newsletter/request', err, session?.user?.id, {
      context: 'Error in newsletterConsentsHandler'
    });
    return internalErrorResponse(error, 'Internal server error');
  }
}

/**
 * Gestionnaire POST pour mettre à jour les consentements
 */
async function updateConsentHandler(
  request: NextRequest, 
  data: NewsletterRequest, 
  session: any
) {
  try {
    const userService = new UserService();
    
    // Récupérer les métadonnées de la requête
    // L'adresse gardée comme preuve du consentement : celle que nginx a vue (`clientIp`), jamais
    // une valeur que le navigateur peut écrire (V3-18). Inconnue : vide, comme avant.
    const address = clientIp(request);
    const ip = address === UNKNOWN_CLIENT_IP ? '' : address;
    const metadata = {
      ip_address: ip,
      user_agent: request.headers.get('user-agent') || ''
    };

    // 131 (10/11/2026) : la sheet d'information du partage des posts a été vue. Ce n'est pas un
    // consentement : rien n'est écrit dans consent.newsletter_consents, aucune notification.
    if ('feedNoticeSeen' in data) {
      await userService.markFeedNoticeSeen(session.user.id);
      return NextResponse.json({ success: true });
    }

    // Mettre à jour l'email dans next-auth.users si fourni
    if (data.email) {
      // Validation de sécurité supplémentaire de l'email
      const emailValidation = validateEmail(data.email);
      if (!emailValidation.isValid) {
        const err = emailValidation.error || 'Invalid email format'
        logger.logError('Security', 'Invalid email format', `Blocked invalid email: ${data.email}`, session.user.id);
        return apiError(400, 'ERR_USER_EMAIL_INVALID', emailValidation.error || 'Invalid email format');
      }
      
      await userService.updateEmail(session.user.id, data.email);
    }
    
    // Normaliser les consentements en un tableau pour traitement uniforme. `origin` (F13) :
    // `sheet` ou `settings`, validé par le schéma ; absent → `settings` (comme avant F13).
    let consentsToUpdate: { type: string, value: boolean, origin?: ConsentOrigin }[] = [];
    
    // Format 1: Consentement unique directement dans l'objet racine
    if ('type' in data && 'value' in data) {
      consentsToUpdate = [{ type: data.type, value: data.value, origin: data.origin }];
    } 
    // Format 2: Tableau de consentements
    else if (data.consents && Array.isArray(data.consents)) {
      consentsToUpdate = data.consents;
    }
    
    // Origine `transfer` (178) : seulement quand l'écran « reprendre vos choix » d'un rattachement de
    // compte attend côté serveur ; sinon une valeur du navigateur se ferait passer pour ce geste.
    if (consentsToUpdate.some((consent) => consent.origin === 'transfer') && !(await hasPendingTransferChoices(session.user.id))) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'No pending transfer choices');
    }

    // Accompagnement personnalisé : un oui aux messages privés du bot exige un compte du réseau lié
    // (l'écran grise l'interrupteur ; la route le vérifie aussi). Sans lui, le bot n'aurait personne
    // à qui écrire : la tâche restait bloquée.
    const linkedProviders = new Set(
      ((session?.user?.social_accounts ?? []) as Array<{ provider?: string }>).map((account) => account.provider)
    );
    for (const consent of consentsToUpdate) {
      const network = DM_CONSENT_NETWORK[consent.type];
      if (consent.value === true && network && !linkedProviders.has(network)) {
        return apiError(400, 'ERR_AUTH_NOT_LINKED', `No linked ${network} account`);
      }
    }

    // Mettre à jour les consentements en série (V3-17) : deux du même type envoyés ensemble
    // donnent deux lignes d'historique, dans l'ordre de la requête.
    for (const consent of consentsToUpdate) {
      // Double protection: Échapper à la fois les caractères SQL et HTML
      const safeType = escapeSqlString(escapeHtml(consent.type));
      await userService.updateConsent(session.user.id, safeType, consent.value, metadata, { origin: consent.origin ?? 'settings' });
    }
    return NextResponse.json({ success: true });
  } catch (error: any) {
    const err = error instanceof Error ? error : new Error(String(error))
    logger.logError('API', 'POST /api/newsletter/request', err, session?.user?.id, {
      context: 'Error in updateConsentHandler'
    });    
    // Le détail (message, code pg) est dans les journaux, pas dans la réponse.
    return internalErrorResponse(error, 'Failed to update consents', { success: false });
  }
}

// Configuration des options de validation
const getOptions = {
  requireAuth: true,
  applySecurityChecks: false, // Pas de body à vérifier pour GET
  skipRateLimit: false
};

const postOptions = {
  requireAuth: true,
  applySecurityChecks: true,
  skipRateLimit: false
};

// Exporter les handlers avec validation
export const GET = withValidation(EmptySchema, newsletterConsentsHandler, getOptions);
export const POST = withValidation(NewsletterRequestSchema, updateConsentHandler, postOptions);