import { useTranslations } from 'next-intl';
import { LegalSections } from '@/components/v3/about/LegalSections';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';

/**
 * Réglages › Mentions légales — ouverte par « À propos » (la carte de la barre desktop, la section des
 * Réglages). Le texte est celui de la page publique (`LegalSections`, 26/11 : un seul contenu) ; ici,
 * l'en-tête d'une sous-page des Réglages. Garde de session : le layout des Réglages.
 *
 * Un composant sans `async` (`useTranslations`) : rendu par la page côté serveur, et dans l'aperçu de
 * `/admin/textes` côté navigateur.
 */
export function LegalScreen() {
  const t = useTranslations('v3Settings.legalPage');
  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <div className="px-6 pb-8">
        <LegalSections />
      </div>
    </div>
  );
}
