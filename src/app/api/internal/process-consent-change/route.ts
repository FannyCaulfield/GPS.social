import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withInternalValidation } from '@/lib/validation/internal-middleware';
import { processConsentChange } from '@/lib/consent/process-consent-change'

// Schéma de validation pour le payload du trigger
const ConsentChangeSchema = z.object({
  user_id: z.string().uuid(),
  consent_type: z.enum(['bluesky_dm', 'mastodon_dm', 'email_newsletter', 'oep_newsletter', 'research_participation']),
  consent_value: z.boolean(),
  old_consent_value: z.boolean().optional().nullable(),
  handle: z.string().optional().nullable(), // Handle pour bluesky_dm/mastodon_dm
  metadata: z.object({
    userAgent: z.string().optional().nullable(),
    ip: z.string().optional().nullable(),
    trigger_operation: z.enum(['INSERT', 'UPDATE']),
    timestamp: z.string()
  })
});

// No legacy repositories; operations go through pg-* repositories

/**
 * Handler principal pour traiter les changements de consent
 */
async function handleConsentChange(
  request: NextRequest,
  validatedData: z.infer<typeof ConsentChangeSchema>
): Promise<NextResponse> {
  try {
    await processConsentChange(validatedData);
    return NextResponse.json({ success: true });

  } catch (error) {
    console.error(' [process-consent-change] Error:', error);
    return NextResponse.json(
      { error: 'Failed to process consent change' },
      { status: 500 }
    );
  }
}

// Export du POST wrappé avec le middleware de validation interne
export const POST = withInternalValidation(
  ConsentChangeSchema,
  handleConsentChange,
  {
    disableInDev: true,        // Désactivé en dev pour faciliter les tests
    requireSignature: true,    // Signature HMAC requise
    logSecurityEvents: true,   // Logs de sécurité activés
    allowEmptyBody: false      // Body requis pour cet endpoint
  }
);