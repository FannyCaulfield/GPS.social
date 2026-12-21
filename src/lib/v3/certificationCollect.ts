/**
 * Les certifications Bluesky de tous les émetteurs (les certificateurs, Fanny, 17/12 et 21/12 ; migration
 * 200 ; `docs/etat/ETAT_identite.md` §1). Règles pures de la collecte de chaque nuit
 * (`src/scripts/certifications-collecte.mjs`) : rien ici ne fait d'appel réseau.
 *
 * Une certification est un enregistrement `app.bsky.graph.verification` publié par l'émetteur dans son
 * dépôt : `{ subject: DID, handle, displayName, createdAt }`. N'importe qui peut en publier sur n'importe
 * qui ; Bluesky ne montre que celles des émetteurs qu'il reconnaît, et seulement tant que le pseudo et le
 * nom du compte certifié sont ceux de la certification (un changement de nom l'invalide). On garde la même
 * règle, pour tous les émetteurs, et on écarte toujours une auto-certification.
 */

const DID = /^did:(?:plc|web):[a-zA-Z0-9._:%-]{1,200}$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/

/** Une certification lue dans le dépôt d'un émetteur (ce qui en est gardé). */
export type CertificationRecord = { subject: string; handle: string; displayName: string; createdAt: string | null }

/** Le profil d'un compte certifié, tel que `getProfiles` le rend aujourd'hui. */
export type SubjectProfile = { did: string; handle: string; displayName: string }

/** Une certification retenue : l'émetteur, le compte certifié, la personne morale quand c'en est une. */
export type KeptCertification = { issuerDid: string; subjectDid: string; publicAccountId: string | null; certifiedAt: string | null }

/** Nos comptes Bluesky : les DID des membres, et les personnes morales par DID ou par pseudo. */
export type OurSubjects = {
  memberDids: ReadonlySet<string>
  publicByDid: ReadonlyMap<string, string>
  publicByHandle: ReadonlyMap<string, string>
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** Un pseudo comparable : minuscules, sans `@` ni point final. */
export function normalizeHandle(value: unknown): string {
  return text(value).toLowerCase().replace(/^@/, '').replace(/\.$/, '')
}

/** L'enregistrement relu comme une donnée venue d'ailleurs ; null s'il ne se lit pas. */
export function toCertificationRecord(value: unknown): CertificationRecord | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.subject !== 'string' || !DID.test(v.subject)) return null
  const handle = normalizeHandle(v.handle)
  if (!handle) return null
  const createdAt = typeof v.createdAt === 'string' && ISO_DATE.test(v.createdAt) && !Number.isNaN(Date.parse(v.createdAt))
    ? new Date(v.createdAt).toISOString()
    : null
  return { subject: v.subject, handle, displayName: text(v.displayName), createdAt }
}

/** Un profil de `getProfiles` relu ; null s'il ne se lit pas. */
export function toSubjectProfile(value: unknown): SubjectProfile | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.did !== 'string' || !DID.test(v.did)) return null
  const handle = normalizeHandle(v.handle)
  if (!handle || handle === 'handle.invalid') return null
  return { did: v.did, handle, displayName: text(v.displayName) }
}

/** La certification vise-t-elle un de nos comptes ? (avant de lire les profils) */
export function concernsUs(record: CertificationRecord, ours: OurSubjects): boolean {
  return ours.memberDids.has(record.subject) || ours.publicByDid.has(record.subject) || ours.publicByHandle.has(record.handle)
}

/**
 * La certification retenue, ou null : jamais une auto-certification ; le compte certifié doit être à nous
 * et avoir aujourd'hui le pseudo et le nom de la certification (la règle de Bluesky).
 */
export function keepCertification(
  issuerDid: string,
  record: CertificationRecord,
  profile: SubjectProfile | undefined,
  ours: OurSubjects,
): KeptCertification | null {
  if (!profile || profile.did !== record.subject || record.subject === issuerDid) return null
  if (profile.handle !== record.handle || profile.displayName !== record.displayName) return null
  const publicAccountId = ours.publicByDid.get(record.subject) ?? ours.publicByHandle.get(profile.handle) ?? null
  if (!ours.memberDids.has(record.subject) && !publicAccountId) return null
  return { issuerDid, subjectDid: record.subject, publicAccountId, certifiedAt: record.createdAt }
}

/** Le point d'accès PDS d'un document DID (`#atproto_pds`), ou null. */
export function pdsEndpoint(didDocument: unknown): string | null {
  if (!didDocument || typeof didDocument !== 'object') return null
  const services = (didDocument as { service?: unknown }).service
  if (!Array.isArray(services)) return null
  for (const service of services) {
    if (!service || typeof service !== 'object') continue
    const s = service as Record<string, unknown>
    const id = typeof s.id === 'string' ? s.id : ''
    if ((id === '#atproto_pds' || id.endsWith('#atproto_pds')) && typeof s.serviceEndpoint === 'string') {
      try {
        const url = new URL(s.serviceEndpoint)
        if (url.protocol === 'https:') return url.origin
      } catch {
        return null
      }
    }
  }
  return null
}

/** L'émetteur reconnu par Bluesky (`verification.trustedVerifierStatus` de son profil). */
export function isTrustedVerifier(profile: unknown): boolean {
  if (!profile || typeof profile !== 'object') return false
  const verification = (profile as { verification?: unknown }).verification
  return Boolean(verification && typeof verification === 'object' && (verification as { trustedVerifierStatus?: unknown }).trustedVerifierStatus === 'valid')
}
