import { NextRequest, NextResponse } from 'next/server';
import { z, ZodError } from 'zod';
import type { Session } from 'next-auth';
import { auth } from '@/app/auth'; 
import logger from '@/lib/log_utils';
import { 
  secureSupportContentExtended, 
  validateDataTypes,
  safeUrlDecode,
  detectDangerousContent,
  type SupportFormData
} from '@/lib/security-utils';
import { 
  checkRateLimit, 
  rateLimitResponse, 
  RATE_LIMIT_CONFIGS,
  type RateLimitConfig 
} from './rate-limit';
import { detectXssPayload } from '@/lib/security/xss-detection';
import { detectSqlInjectionPayload } from '@/lib/security/sql-detection';
import { touchUserPresence } from '@/lib/services/providerAccountSyncService';
import { apiError, internalErrorResponse } from '@/lib/api-errors';
import { clientIp } from '@/lib/clientIp';
import { adminAccessOf } from '@/lib/admin/adminAccess';
import { contentTypeIs, isCrossSiteRequest } from './origin';

// Safe detector for Next.js redirect errors (e.g., NEXT_REDIRECT from NextAuth signIn)
function isNextRedirect(err: unknown): boolean {
  try {
    const digest = (err as any)?.digest;
    if (typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT')) {
      return true;
    }
    return !!(err && typeof err === 'object' && 'digest' in (err as any) && (err as any).digest === 'NEXT_REDIRECT');
  } catch {
    return false;
  }
}

/**
 * Les erreurs zod rendues et journalisées : les 20 premières et leur nombre, jamais toutes.
 * zod 3 vérifie chaque élément d'une liste, même au-delà de son `.max()`, et garde une erreur par
 * élément faux (GHSA-mrhx-c7xc-m3w5, corrigé en zod 4 seulement) : un corps de liste géant ferait
 * sinon un journal et une réponse de centaines de Mo. Même forme qu'avant (`name`, `issues`).
 * Ne lit jamais `error.message` (en zod 3, toutes les erreurs mises en JSON).
 */
export const MAX_REPORTED_ZOD_ISSUES = 20;

/**
 * Le plus grand nombre d'éléments qu'une liste (ou de clés qu'un objet) d'un corps JSON peut avoir
 * avant zod, par défaut. Plus longues listes légitimes au 19/11 : `follow-jobs` 1 000, import des
 * personnes morales 5 000. Sans ce plafond, 2 Mo de `[1,1,…]` donnent à zod 3 un million
 * d'erreurs (675 Mo mesurés sur le schéma de `follow-jobs`).
 */
export const DEFAULT_MAX_COLLECTION_ITEMS = 10000;

/** Vrai dès qu'une liste ou un objet de `value` dépasse `limit` éléments (parcours sans récursion). */
export function hasOversizedCollection(value: unknown, limit: number): boolean {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === null || typeof current !== 'object') continue;
    const children = Array.isArray(current) ? current : Object.values(current as Record<string, unknown>);
    if (children.length > limit) return true;
    for (const child of children) if (child !== null && typeof child === 'object') stack.push(child);
  }
  return false;
}

export function zodErrorDetails(error: ZodError): { name: 'ZodError'; issues: ZodError['issues']; issueCount: number } {
  return { name: 'ZodError', issues: error.issues.slice(0, MAX_REPORTED_ZOD_ISSUES), issueCount: error.issues.length };
}

export interface ValidationOptions {
  requireAuth?: boolean;
  applySecurityChecks?: boolean;
  customRateLimit?: Partial<RateLimitConfig>;
  skipRateLimit?: boolean;
  expectedContentType?: string;
  validateQueryParams?: boolean; 
  queryParamsSchema?: z.ZodSchema<any>; 
  excludeFromSecurityChecks?: string[]; // Liste des champs à exclure des vérifications de sécurité (body)
  excludeQueryParamsFromSecurity?: string[]; // Liste des query params à exclure des vérifications de sécurité (URL)
  /**
   * Routes de dépôt seulement : plafond du corps, vérifié sur `Content-Length` AVANT toute lecture
   * (`formData()` et `text()` chargent tout le corps en mémoire). Absent ou illisible → 400
   * `ERR_UPLOAD_INVALID_FORMAT` ; au-dessus → 400 `ERR_UPLOAD_TOO_LARGE`. Node ne lit jamais plus
   * que la longueur déclarée ; un envoi `chunked` (sans longueur) est refusé.
   */
  maxUploadBytes?: number;
  /**
   * Plafond du nombre d'éléments de toute liste (et de clés de tout objet) du corps JSON, vérifié
   * avant zod : au-dessus, 400 `ERR_SRV_VALIDATION`. Défaut `DEFAULT_MAX_COLLECTION_ITEMS` ; à
   * monter seulement pour une route qui en reçoit davantage (archive LinkedIn : 100 000).
   */
  maxCollectionItems?: number;
  /**
   * Routes de `/admin` (relevé du 13/11) : tout autre compte, connecté ou non, reçoit la 404 sans
   * corps de la page — avant la limite, la lecture du corps et la validation (sans quoi un non-admin
   * recevait 400 et les détails du schéma, ou 401). Le gestionnaire vérifie encore (deux verrous).
   */
  adminOnly?: boolean;
  /**
   * Routes appelées en continu par l'infrastructure (`/api/admin/check`, la porte de `/umami`, à
   * chaque requête de l'interface d'Umami) : ni mise à jour de présence ni ligne de journal pour une
   * session absente.
   */
  lightweight?: boolean;
}

/**
 * Extrait l'identifiant pour le rate limiting selon la configuration
 */
async function getRateLimitIdentifier(
  request: NextRequest,
  config: RateLimitConfig,
  session?: any
): Promise<string> {
  switch (config.identifier) {
    case 'ip':
      // `x-real-ip` (nginx), sinon la dernière valeur de `x-forwarded-for` : jamais une valeur écrite par le client (V3-08).
      return clientIp(request);
    
    case 'userId':
      return session?.user?.id || 'anonymous';
    
    case 'email':
      try {
        const body = await request.clone().json();
        return body.email || 'no-email';
      } catch {
        return 'no-email';
      }
    
    default:
      return 'unknown';
  }
}

/**
 * Plafonds du filtre anti-injection. Ses regex coûtent de l'ordre de 10 ms par Ko : sans plafond,
 * un corps de 2 Mo (la limite de nginx) tenait le process plusieurs secondes, et une seule route
 * publique suffisait. Un champ plus long que SECURITY_SCAN_MAX_FIELD_CHARS est refusé sans être lu ;
 * au-delà de SECURITY_SCAN_MAX_TOTAL_CHARS lus dans une requête, elle est refusée. Le plus gros corps
 * légitime filtré (1 000 comptes de l'ancien front, `SendFollowRequestSchema`) reste loin dessous ;
 * les champs longs voulus (CSV, textes de l'admin, archives) sont dans `excludeFromSecurityChecks`.
 */
export const SECURITY_SCAN_MAX_FIELD_CHARS = 10_000
export const SECURITY_SCAN_MAX_TOTAL_CHARS = 500_000

/**
 * Applique les vérifications de sécurité sur les données
 */
async function performSecurityValidation(
  data: any,
  endpoint: string,
  userId?: string,
  excludeFromSecurityChecks: string[] = []
): Promise<{ isSecure: boolean; errors: string[] }> {
  const errors: string[] = [];
  let scannedChars = 0;
  let budgetExceeded = false;

  // Vérification SQL injection et XSS sur tous les champs string
  const checkSecurityPatterns = (obj: any, path = ''): void => {
    for (const [key, value] of Object.entries(obj)) {
      if (budgetExceeded) return;
      const currentPath = path ? `${path}.${key}` : key;
      
      // Vérifier si le champ actuel est dans la liste des exclusions
      if (excludeFromSecurityChecks.includes(currentPath) || 
          (path === '' && excludeFromSecurityChecks.includes(key))) {
        continue;
      }
      
      if (typeof value === 'string') {
        if (value.length > SECURITY_SCAN_MAX_FIELD_CHARS) {
          errors.push(`Field too long for security checks: ${currentPath} (${value.length} chars)`);
          continue;
        }
        scannedChars += value.length;
        if (scannedChars > SECURITY_SCAN_MAX_TOTAL_CHARS) {
          errors.push(`Request too large for security checks (> ${SECURITY_SCAN_MAX_TOTAL_CHARS} chars)`);
          budgetExceeded = true;
          return;
        }

        // Check SQL injection
        const sqlResult = detectSqlInjectionPayload(value);
        if (sqlResult.isVulnerable) {
          errors.push(`SQL injection detected in field: ${currentPath} (Risk: ${sqlResult.riskLevel})`);
          logger.logError('Security', 'SQL injection detected', `Field: ${currentPath}`, userId || 'anonymous', {
            patterns: sqlResult.detectedPatterns.slice(0, 3),
            riskLevel: sqlResult.riskLevel,
            value: value.substring(0, 100) // Log only first 100 chars
          });
        }
        
        // Check XSS using new function from xss-detection
        const xssResult = detectXssPayload(value);
        if (xssResult.isVulnerable) {
          errors.push(`XSS detected in field: ${currentPath} (Risk: ${xssResult.riskLevel})`);
          logger.logError('Security', 'XSS detected', `Field: ${currentPath}`, userId || 'anonymous', {
            patterns: xssResult.detectedPatterns.slice(0, 3),
            riskLevel: xssResult.riskLevel,
            value: value.substring(0, 100)
          });
        }
      } else if (typeof value === 'object' && value !== null) {
        checkSecurityPatterns(value, currentPath);
      }
    }
  };
  
  checkSecurityPatterns(data);
  
  // Pour l'endpoint support, utiliser la fonction existante
  if (endpoint === '/api/support' && data.message && data.email) {
    const supportData: SupportFormData = {
      message: String(data.message),
      email: String(data.email)
    };
    
    const securityResult = secureSupportContentExtended(supportData, userId);
    if (!securityResult.isSecure) {
      errors.push(...(securityResult.securityReport.errors || []));
    }
  }
  
  // TODO: Ajouter des vérifications de sécurité spécifiques pour chaque endpoint
  
  
  return {
    isSecure: errors.length === 0,
    errors
  };
}

/**
 * Détecte les tentatives de pollution de prototype dans une chaîne JSON
 */
function detectPrototypePollution(jsonString: string): boolean {
  // Recherche des motifs suspects dans la chaîne JSON
  const dangerousPatterns = [
    /"__proto__"\s*:/i,
    /"constructor"\s*:/i,
    /"prototype"\s*:/i,
    /\[\s*"__proto__"\s*\]/i,
    /\[\s*"constructor"\s*\]/i,
    /\[\s*"prototype"\s*\]/i
  ];
  
  return dangerousPatterns.some(pattern => pattern.test(jsonString));
}

/**
 * Valide les paramètres d'URL pour détecter les tentatives d'attaque
 */
function validateQueryParameters(
  url: URL,
  endpoint: string,
  userId?: string,
  excludeKeys: string[] = []
): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];
  const searchParams = url.searchParams;
  
  // Vérifier chaque paramètre d'URL
  for (const [key, value] of searchParams.entries()) {
    // Exclure certains paramètres (ex: OAuth state) des checks de sécurité pour éviter les faux positifs
    if (excludeKeys.includes(key)) {
      continue;
    }
    // Vérifier les tentatives de pollution de prototype dans les clés
    const protoRegex = /(__proto__|constructor|prototype)/i;
    if (protoRegex.test(key)) {
      errors.push(`Potential prototype pollution detected in query parameter key: ${key}`);
      logger.logError('Security', `Prototype pollution attempt in URL params for ${endpoint}`, userId || 'anonymous', 
        key, value
      );
      continue;
    }
    
    // Vérifier les tentatives de pollution de prototype dans les valeurs
    if (protoRegex.test(value)) {
      errors.push(`Potential prototype pollution detected in query parameter value: ${key}=${value}`);
      logger.logError('Security', `Prototype pollution attempt in URL params for ${endpoint}`, userId || 'anonymous', 
        key,
        value
      );
      continue;
    }
    
    // Vérifier les attaques JSONP
    if (key === 'callback' || key === 'jsonp') {
      errors.push(`JSONP callback parameter detected: ${key}`);
      logger.logError('Security', `JSONP callback attempt in URL params for ${endpoint}`, userId || 'anonymous', 
        key,
        value
      );
      continue;
    }
    
    // Vérifier les injections SQL avec point-virgule (;)
    if (value.includes(';')) {
      errors.push(`SQL injection detected in query parameter: ${key}`);
      logger.logError('Security', `SQL injection attempt in URL params for ${endpoint}`, userId || 'anonymous', 
        key,
        value
      );
      continue;
    }
    
    // Vérifier les injections SQL standards
    const sqlResult = detectSqlInjectionPayload(value);
    if (sqlResult.isVulnerable) {
      errors.push(`SQL injection detected in query parameter: ${key} (Risk: ${sqlResult.riskLevel})`);
      logger.logError('Security', `SQL injection attempt in URL params for ${endpoint}`, userId || 'anonymous', 
        key,
        value,
        sqlResult.detectedPatterns.slice(0, 3)[0],
        sqlResult.riskLevel
      );
      continue;
    }
    
    // Détection directe des balises script et autres patterns dangereux
    const dangerousPatterns = [
      /<script/i,
      /<\/script>/i,
      /javascript:/i,
      /on\w+=/i,
      /<iframe/i,
      /<svg/i,
      /alert\s*\(/i,
      /eval\s*\(/i,
      /setTimeout\s*\(/i,
      /setInterval\s*\(/i
    ];
    
    // Vérifier chaque pattern dangereux directement
    let hasDangerousPattern = false;
    for (const pattern of dangerousPatterns) {
      if (pattern.test(value)) {
        errors.push(`XSS detected in query parameter: ${key}`);
        logger.logError('Security', `XSS attempt in URL params for ${endpoint}`, userId || 'anonymous', 
          key,
          value,
          pattern.toString()
        );
        hasDangerousPattern = true;
        break;
      }
    }
    
    if (hasDangerousPattern) {
      continue;
    }
    
    // Utiliser aussi la fonction existante detectDangerousContent comme filet de sécurité
    if (detectDangerousContent(value)) {
      errors.push(`XSS detected in query parameter: ${key}`);
      logger.logError('Security', `XSS attempt in URL params for ${endpoint}`, userId || 'anonymous', 
        key,
        value
      );
      continue;
    }
  }
  
  return {
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Wrapper de validation principal
 */
export function withValidation<Out, In = Out>(
  schema: z.ZodType<Out, z.ZodTypeDef, In>,
  handler: (request: NextRequest, validatedData: Out, session?: any) => Promise<NextResponse>,
  options: ValidationOptions = {}
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const {
      requireAuth = true,
      applySecurityChecks = true,
      customRateLimit,
      skipRateLimit = false,
      expectedContentType,
      validateQueryParams = true, 
      queryParamsSchema = z.object({}).passthrough(), 
      excludeFromSecurityChecks = [],
      excludeQueryParamsFromSecurity = [],
      maxUploadBytes,
      maxCollectionItems = DEFAULT_MAX_COLLECTION_ITEMS,
      adminOnly = false,
      lightweight = false,
    } = options;
    
    const url = new URL(request.url);
    const endpoint = url.pathname;
    const method = request.method;
    
    
    // 0. Requête qui écrit, envoyée par un autre site (V3-19) : refusée avant tout le reste.
    if (isCrossSiteRequest(request)) {
      logger.logError('Security', `${method} ${endpoint}`, 'Cross-site request rejected', 'anonymous',
        request.headers.get('origin') || 'none',
        clientIp(request)
      );
      return apiError(403, 'ERR_SRV_SECURITY_REJECTED', 'Cross-site request rejected');
    }

    try {
      // 1. Authentification
      let session: Session | null = null;
      if (requireAuth) {
        session = await auth();
        
        if (!session?.user?.id) {
          if (adminOnly) return new NextResponse(null, { status: 404 });
          if (!lightweight) {
            logger.logError('Validation', `${method} ${endpoint}`, 'Authentication required but not provided', 'anonymous');
          }
          return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized');
        }

        if (adminOnly) {
          const access = adminAccessOf(session.user);
          if (access === 'none') return new NextResponse(null, { status: 404 });
          // L'admin, mais sa connexion Mastodon a plus de 12 h : se reconnecter (adminAccess.ts).
          if (access === 'stale') return apiError(401, 'ERR_AUTH_REAUTH_REQUIRED', 'Admin login too old');
        }

        if (!lightweight) {
          void touchUserPresence(session.user.id).catch((error) => {
            logger.logError('Presence', `${method} ${endpoint}`, 'Failed to process user presence side effect', session?.user?.id || 'anonymous', {
              error,
            });
          })
        }
      }
      
      // 2. Validation des paramètres d'URL
      if (validateQueryParams) {        
        // Vérification de sécurité des paramètres d'URL
        const queryParamsValidation = validateQueryParameters(url, endpoint, session?.user?.id, excludeQueryParamsFromSecurity);
        
        if (!queryParamsValidation.isValid) {
          logger.logError('Security', `${method} ${endpoint}`, 'URL parameters validation failed', session?.user?.id || 'anonymous', 
            queryParamsValidation.errors,
            clientIp(request),
            request.headers.get('user-agent') || 'unknown'
          );
          
          return apiError(400, 'ERR_SRV_SECURITY_REJECTED', 'URL parameters validation failed', {
            details: queryParamsValidation.errors
          });
        }
        
        // Validation du schéma Zod pour les paramètres d'URL si fourni
        try {
          const queryParams = Object.fromEntries(url.searchParams);
          // logger.logInfo('Validation', `${method} ${endpoint}`, 'Validating URL parameters with schema', session?.user?.id || 'anonymous', {
          //   params: queryParams
          // });
          
          queryParamsSchema.parse(queryParams);
        } catch (error) {
          if (error instanceof ZodError) {
            const details = zodErrorDetails(error);
            logger.logError('Validation', `${method} ${endpoint}`, 'URL parameters schema validation failed', session?.user?.id || 'anonymous', 
              details
            );
            
            return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed', { details });
          }
          throw error;
        }
        
      }
      
      // 3. Rate limiting
      if (!skipRateLimit) {
        const rateLimitConfig = customRateLimit 
          ? { ...(RATE_LIMIT_CONFIGS[endpoint] || RATE_LIMIT_CONFIGS.default), ...customRateLimit }
          : (RATE_LIMIT_CONFIGS[endpoint] || RATE_LIMIT_CONFIGS.default);
        
        
        const identifier = await getRateLimitIdentifier(request, rateLimitConfig, session);
        const rateLimitResult = await checkRateLimit(endpoint, identifier, customRateLimit);
        
        if (!rateLimitResult.allowed) {
          logger.logError('Security', `${method} ${endpoint}`, 'Rate limit exceeded', session?.user?.id || 'anonymous', 
            identifier,
            rateLimitResult.retryAfter?.toString()
          );
          return rateLimitResponse(rateLimitResult, rateLimitConfig);
        }
      }
      
      // 3 bis. Taille du corps des routes de dépôt, avant de le lire
      if (maxUploadBytes !== undefined && ['POST', 'PUT', 'PATCH'].includes(method)) {
        const lengthHeader = request.headers.get('content-length');
        const declared = lengthHeader !== null && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : NaN;
        if (!Number.isFinite(declared)) {
          logger.logError('Validation', `${method} ${endpoint}`, 'Missing or invalid Content-Length', session?.user?.id || 'anonymous');
          return apiError(400, 'ERR_UPLOAD_INVALID_FORMAT', 'Content-Length required');
        }
        if (declared > maxUploadBytes) {
          logger.logError('Validation', `${method} ${endpoint}`, 'Request body too large', session?.user?.id || 'anonymous', {
            declared,
            max: maxUploadBytes,
          });
          return apiError(400, 'ERR_UPLOAD_TOO_LARGE', 'Request body too large');
        }
      }

      // 4. Parsing et validation Zod
      let data: Out;
      try {
        // Ne parser le body que pour les méthodes qui en ont un
        if (['POST', 'PUT', 'PATCH'].includes(method)) {          
          // Vérifier si c'est une requête multipart/form-data
          const contentType = request.headers.get('content-type') || '';
          const isFormData = contentType.startsWith('multipart/form-data');

          
          // Vérifier si le Content-Type correspond à celui attendu
          if (expectedContentType) {
            const isValidContentType = 
              expectedContentType === 'multipart/form-data' ? isFormData : 
              contentTypeIs(contentType, expectedContentType);
            
            if (!isValidContentType) {
              logger.logError('Validation', `${method} ${endpoint}`, 'Invalid content type', session?.user?.id || 'anonymous', 
                expectedContentType,
                contentType
              );
              return apiError(400, 'ERR_SRV_CONTENT_TYPE', `Invalid content type. Expected: ${expectedContentType}`);
            }
          }
          
          if (isFormData) {
            // Pour les requêtes FormData, on utilise un objet vide pour la validation Zod
            // La validation des fichiers sera faite dans le handler
            data = schema.parse({});
          } else if (contentTypeIs(contentType, 'application/json')) {
            // Pour les requêtes JSON standard
            try {
              const bodyText = await request.text();
              
              // Vérifier les tentatives de pollution de prototype avant le parsing
              if (detectPrototypePollution(bodyText)) {
                
                return apiError(400, 'ERR_SRV_SECURITY_REJECTED', 'Validation failed', {
                  details: [{ path: '', message: 'Potential prototype pollution detected' }]
                });
              }
              
              try {
                data = JSON.parse(bodyText);
                if (hasOversizedCollection(data, maxCollectionItems)) {
                  logger.logError('Validation', `${method} ${endpoint}`, 'Collection too large', session?.user?.id || 'anonymous', {
                    max: maxCollectionItems,
                  });
                  return apiError(400, 'ERR_SRV_VALIDATION', 'Validation failed', {
                    details: [{ path: '', message: `Collection too large (max ${maxCollectionItems} items)` }],
                  });
                }
                data = schema.parse(data);
              } catch (jsonError) {
                if (jsonError instanceof ZodError) {
                  const details = zodErrorDetails(jsonError);
                  logger.logError('Validation', `${method} ${endpoint}`, 'Schema validation failed', session?.user?.id || 'anonymous', 
                    details
                  );
                  return apiError(400, 'ERR_SRV_VALIDATION', 'Validation failed', { details });
                }
                const err = jsonError instanceof Error ? jsonError : new Error(String(jsonError))
                logger.logError('Validation', `${method} ${endpoint}`, 'JSON parsing failed', session?.user?.id || 'anonymous', 
                  err.message
                );
                return apiError(400, 'ERR_SRV_VALIDATION', 'Validation failed', { details: err });
              }
            } catch (jsonError) {
              const err = jsonError instanceof Error ? jsonError : new Error(String(jsonError))
              logger.logError('Validation', `${method} ${endpoint}`, 'JSON parsing failed', session?.user?.id || 'anonymous', 
                err.message
              );
              return apiError(400, 'ERR_SRV_VALIDATION', 'Validation failed', {
                details: [{ path: '', message: `Invalid JSON format: ${jsonError instanceof Error ? jsonError.message : String(jsonError)}` }]
              });
            }
          } else {
            // Cas où il n'y a ni JSON ni FormData valide
            // On utilise un objet vide pour la validation Zod
            // Le handler devra vérifier si les données nécessaires sont présentes
            data = schema.parse({});
          }
        } else {
          // Pour GET/DELETE, utiliser un objet vide ou les query params
          data = schema.parse({});
        }
      } catch (error) {
        if (error instanceof ZodError) {
          const details = zodErrorDetails(error);
          logger.logError('Validation', `${method} ${endpoint}`, 'Schema validation failed', session?.user?.id || 'anonymous', 
            details
          );
          
          return apiError(400, 'ERR_SRV_VALIDATION', 'Validation failed', { details });
        }
        throw error;
      }
      
      // 4. Vérifications de sécurité
      if (applySecurityChecks) {
        const securityCheck = await performSecurityValidation(data, endpoint, session?.user?.id, excludeFromSecurityChecks);
        
        if (!securityCheck.isSecure) {
          logger.logError('Security', `${method} ${endpoint}`, 'Security validation failed', session?.user?.id || 'anonymous', 
            securityCheck.errors,
            clientIp(request),
            request.headers.get('user-agent') || 'unknown'
          );
          
          return apiError(400, 'ERR_SRV_SECURITY_REJECTED', 'Security validation failed', {
            details: securityCheck.errors
          });
        }
        
      }
      
      // 5. Appel du handler avec les données validées
      const response = await handler(request, data, session);
      
      return response;
      
    } catch (error) {
      // Allow Next.js framework redirects (e.g., from NextAuth signIn) to bubble through
      if (isNextRedirect(error)) {
        throw error;
      }

      // Filet terminal : tout ce qu'aucune route n'a prévu. 503 si une dépendance est
      // injoignable, 500 sinon — et on journalise, ce filet avalait l'erreur sans trace.
      const err = error instanceof Error ? error : new Error(String(error));
      logger.logError('API', `${method} ${endpoint}`, err, 'anonymous', {
        context: 'Unhandled error in withValidation'
      });
      return internalErrorResponse(error);
    }
   };
 }

/**
 * Version simplifiée pour les endpoints publics
 * Supports Zod schemas with different input/output types (e.g., with .default())
 */
export function withPublicValidation<TOutput, TInput = TOutput>(
  schema: z.ZodType<TOutput, z.ZodTypeDef, TInput>,
  handler: (request: NextRequest, validatedData: TOutput) => Promise<NextResponse>,
  options: Omit<ValidationOptions, 'requireAuth'> = {}
) {
  
  return withValidation(
    schema as unknown as z.ZodSchema<TOutput>,
    async (req, data) => handler(req, data as TOutput),
    { ...options, requireAuth: false }
  );
}
