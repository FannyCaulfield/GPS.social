import { saveLanguagePreference } from '@/lib/services/settingsService';

/** Clé du cache local de la langue préférée (lue par ensureLanguagePreference, Header de l'ancien front). */
export function languageStorageKey(userId: string) {
  return `user_language_${userId}`;
}

/**
 * Enregistre la langue choisie : POST /api/users/language, puis le cache local. Partagé par le
 * Header de l'ancien front et les Réglages v3. Un échec de la route n'empêche pas le changement de
 * langue à l'écran : il est journalisé, comme avant.
 */
export async function persistLanguage(userId: string | undefined, language: string): Promise<void> {
  if (!userId) return;
  const result = await saveLanguagePreference(language);
  if (!result.ok) console.error('Error saving language preference:', result.code);
  try {
    localStorage.setItem(languageStorageKey(userId), language);
  } catch {
    // Stockage bloqué : la préférence serveur suffit.
  }
}
