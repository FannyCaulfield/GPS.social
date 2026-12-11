import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { SOURCE_CODE_TAGS_URL } from '@/lib/v3/about';
import { CHANGELOG, changelogKey } from '@/lib/v3/changelog';

const LINK_CLASSES = 'font-medium text-interactive underline underline-offset-2';

/**
 * Réglages › Historique des versions (11/12) — ouverte par « À propos » (la carte de la barre desktop, la
 * section des Réglages). Les versions de `CHANGELOG`, la plus récente en tête : le numéro, le jour, les
 * nouveautés en liste. En tête, une phrase et le lien vers les versions du dépôt public (GitLab, nouvel
 * onglet). Au dessin de Mentions légales (`LegalSections`) : intertitres en Fragment Mono, corps en
 * `caption`. Garde de session : le layout des Réglages.
 *
 * Un composant sans `async` (`useTranslations`) : rendu par la page côté serveur, et dans l'aperçu de
 * `/admin/textes` côté navigateur. Le jour se lit en UTC (une date sans heure).
 */
export function ChangelogScreen() {
  const t = useTranslations('v3Settings.changelogPage');
  const newTab = useTranslations('v3About')('newTab');
  const format = useFormatter();
  const gitlab = (chunks: ReactNode) => (
    <a href={SOURCE_CODE_TAGS_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASSES}>
      {chunks}
      <span className="sr-only"> {newTab}</span>
    </a>
  );

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <div className="flex flex-col gap-6 px-6 pb-8">
        <p className="font-body text-caption leading-copy text-on-bg">{t.rich('intro', { link: gitlab })}</p>
        {CHANGELOG.map((entry) => {
          const key = changelogKey(entry.version);
          const titleId = `changelog-${key}`;
          return (
            <section key={entry.version} aria-labelledby={titleId} className="flex flex-col gap-2">
              <h2 id={titleId} className="flex flex-wrap items-baseline gap-x-2 font-display text-body leading-[normal] text-on-bg">
                {t('version', { version: entry.version })}
                <span className="font-body text-micro text-on-bg-muted">
                  {format.dateTime(new Date(`${entry.date}T00:00:00Z`), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}
                </span>
              </h2>
              <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-on-bg-muted">
                {entry.items.map((item) => (
                  <li key={item} className="font-body text-caption leading-copy text-on-bg-muted">
                    {t(`versions.${key}.${item}`)}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
