import { z } from 'zod';

/**
 * Le corps de POST /api/upload/linkedin-archive : les relations de `Connections.csv`, lues dans le
 * navigateur (`src/lib/v3/archive/prepareArchive.ts`). Hors de la route : un fichier `route.ts` de
 * Next n'exporte que ses méthodes.
 */

export const LinkedInArchiveRecordSchema = z.object({
  firstName: z.string().max(255),
  lastName: z.string().max(255),
  profileUrl: z.string().url().max(2048),
  profileUrlNormalized: z.string().max(255),
  emailAddress: z.string().email().nullable(),
  company: z.string().max(255).nullable(),
  position: z.string().max(255).nullable(),
  connectedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
});

export const MAX_LINKEDIN_RECORDS = 100000;

/**
 * `records` en deux temps, à cause de zod 3 (GHSA-mrhx-c7xc-m3w5, corrigé en zod 4 seulement) :
 * `z.array(X).max(n)` vérifie quand même chaque élément et garde une erreur par champ faux ; un corps
 * de 50 Mio de lignes vides en ferait des dizaines de millions, et la mémoire de l'app n'y tiendrait
 * pas. D'abord le nombre de lignes (refus sans lire les lignes : `.pipe` s'arrête là), puis les
 * lignes une à une, en s'arrêtant à la première fausse : une seule erreur, avec son numéro de ligne.
 */
const LinkedInArchiveRecordsSchema = z
  .array(z.unknown())
  .min(1)
  .max(MAX_LINKEDIN_RECORDS)
  .pipe(
    z.unknown().transform((rows, ctx) => {
      const list = rows as unknown[];
      const records: z.infer<typeof LinkedInArchiveRecordSchema>[] = [];
      for (let index = 0; index < list.length; index += 1) {
        const parsed = LinkedInArchiveRecordSchema.safeParse(list[index]);
        if (!parsed.success) {
          for (const issue of parsed.error.issues.slice(0, 5)) ctx.addIssue({ ...issue, path: [index, ...issue.path] } as z.IssueData);
          return z.NEVER;
        }
        records.push(parsed.data);
      }
      return records;
    }),
  );

export const LinkedInArchiveUploadSchema = z.object({
  records: LinkedInArchiveRecordsSchema,
});
