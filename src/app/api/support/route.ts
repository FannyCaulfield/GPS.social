import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { auth } from '@/app/auth';
import logger from '@/lib/log_utils';
import { secureSupportContentExtended, type SupportFormData } from '@/lib/security-utils';
import { withValidation } from '@/lib/validation/middleware';
import { SupportRequestSchema, type SupportRequest } from '@/lib/validation/schemas';
import { apiError, internalErrorResponse } from '@/lib/api-errors';
import { checkRateLimit, rateLimitResponse, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit';
import { SUPPORT_MAIL_ENDPOINT, supportMailKey, supportSiteLabel } from '@/lib/supportMail';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || "587"),
  secure: process.env.SMTP_PORT === "465",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// Handler avec le nouveau middleware
export const POST = withValidation(
  SupportRequestSchema,
  async (request: NextRequest, data: SupportRequest) => {
    try {
      const session = await auth();
      
      // Construire le formData pour la fonction de sécurité existante
      const formData: SupportFormData = {
        message: data.message,
        email: data.email
      };

      // SÉCURISATION MULTI-COUCHES (garder la logique existante)
      const securityResult = secureSupportContentExtended(formData, session?.user?.id);
      
      // Note : Les vérifications SQL/XSS sont déjà faites par le middleware,
      // mais on garde ce check pour la sanitisation HTML et autres validations spécifiques
      if (!securityResult.isSecure) {
        let errorMessage = 'Content validation failed. Please check your message.';
        
        if (securityResult.securityReport.sqlInjectionDetected) {
          errorMessage = 'Potential SQL injection detected. Please review your message.';
        } else if (securityResult.securityReport.tamperingDetected) {
          errorMessage = 'Invalid request format detected.';
        }
        
        return apiError(400, 'ERR_SRV_SECURITY_REJECTED', errorMessage);
      }

      // Plafond par adresse saisie, compté juste avant l'envoi (src/lib/supportMail.ts)
      const perEmail = await checkRateLimit(SUPPORT_MAIL_ENDPOINT, supportMailKey(data.email));
      if (!perEmail.allowed) {
        return rateLimitResponse(perEmail, RATE_LIMIT_CONFIGS[SUPPORT_MAIL_ENDPOINT]);
      }

      // Construire le sujet avec le site (prod ou beta) et le statut d'authentification
      const site = supportSiteLabel();
      const siteTag = site ? `[${site}] ` : '';
      const authStatus = session?.user 
        ? `[Auth - ID: ${session.user.id}]` 
        : '[Non Auth]';
      
      try {
        const mailOptions = {
          from: process.env.EMAIL_USER,
          to: process.env.EMAIL_USER,
          subject: `Support ${siteTag}${authStatus}: Message from ${data.email}`,
          replyTo: data.email,
          // Toujours inclure la version text pour la sécurité
          text: `
Nouveau message de support${site ? ` (${site})` : ''}

${session?.user ? `Utilisateur ID: ${session.user.id}` : 'Utilisateur: Non authentifié'}
Email: ${data.email}

Message:
${securityResult.textContent}

---
Niveau de sécurité: ${securityResult.securityReport.securityLevel}
          `.trim(),
          // Version HTML sécurisée (si disponible et seulement si le niveau de sécurité est 'safe')
          html: securityResult.htmlContent && securityResult.securityReport.securityLevel === 'safe' ? `
            <h2>Nouveau message de support${site ? ` (${site})` : ''}</h2>
            ${session?.user ? `<p><strong>Utilisateur ID:</strong> ${session.user.id}</p>` : '<p><strong>Utilisateur:</strong> Non authentifié</p>'}
            <p><strong>Email:</strong> ${data.email}</p>
            <p><strong>Message:</strong></p>
            <div style="border-left: 3px solid #ccc; padding-left: 15px; margin: 10px 0;">
              ${securityResult.htmlContent}
            </div>
            <hr>
            <p style="font-size: 12px; color: #666;">
              <strong>Sécurité:</strong> ${securityResult.securityReport.securityLevel} | 
              <strong>Validation:</strong> ${securityResult.securityReport.errors.length === 0 ? 'Passed' : 'Issues detected'}
            </p>
          ` : undefined
        };

        await transporter.sendMail(mailOptions);


        return NextResponse.json({ success: true });
      } catch (mailError) {
        // Log détaillé de l'erreur d'envoi d'email
        const err = mailError instanceof Error ? mailError : new Error(String(mailError))
        logger.logError('API', 'Failed to send support email', err, session?.user?.id || 'anonymous', {
          context: 'Mail send error',
          securityLevel: securityResult.securityReport.securityLevel
        });
        
        return internalErrorResponse(mailError, 'Failed to send email');
      }
    } catch (error) {
      const session = await auth();
      const err = error instanceof Error ? error : new Error(String(error))
      logger.logError('API', 'POST /api/support', err, session?.user?.id || 'anonymous', {
        context: 'Unexpected error in support handler'
      });
      return internalErrorResponse(error, 'Failed to send email');
    }
  },
  {
    requireAuth: false, // Permettre les soumissions anonymes
    applySecurityChecks: true,
    skipRateLimit: false
  }
);