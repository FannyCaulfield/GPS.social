import { useCallback, useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import {
  postFeedNoticeSeen,
  postNewsletterConsents,
  updateNewsletterConsents,
  ConsentType,
  ConsentOrigin,
  ConsentUpdateResult,
  NewsletterData,
  RawNewsletterResponse
} from '@/lib/services/newsletterService';
import { consentAfterWrite } from '@/lib/v3/feedConsent';
import type { ErrorCode } from '@/lib/client-errors';
import { apiRequest } from '@/lib/v3/apiRequest';

/**
 * A hook for managing newsletter preferences and consents
 */
export function useNewsletter() {
  const { data: session } = useSession();
  const [data, setData] = useState<NewsletterData>({
    email: undefined,
    consents: {
      email_newsletter: false,
      oep_newsletter: false,
      research_participation: false,
      personalized_support: false,
      bluesky_dm: false,
      mastodon_dm: false
    },
    feedState: { origin: undefined, seenAt: null }
  });
  const [isLoading, setIsLoading] = useState(true);
  // Vrai une fois les consentements lus : avant, ou si la lecture échoue, les valeurs affichées
  // sont des valeurs par défaut, pas celles de la personne.
  const [isLoaded, setIsLoaded] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // La lecture des consentements a échoué (27/11 : 429 vu en prod, les boutons restaient grisés sans
  // rien dire) : son code, que l'écran affiche avec « Réessayer » (`reload`).
  const [loadError, setLoadError] = useState<ErrorCode | null>(null);
  const [loadSeq, setLoadSeq] = useState(0);
  const reload = useCallback(() => setLoadSeq((n) => n + 1), []);

  // Load initial data
  useEffect(() => {
    const loadData = async () => {
      try {
        setIsLoading(true);
        setLoadError(null);
        const result = await apiRequest<RawNewsletterResponse>('/api/newsletter/request', { cache: 'no-store' });
        if (!result.ok) {
          setLoadError(result.code);
          throw new Error(`Failed to load newsletter data (${result.code})`);
        }
        const rawData: RawNewsletterResponse = result.data;
        
        // Transformer les données brutes en NewsletterData
        const newsletterData: NewsletterData = {
          email: rawData.email,
          consents: {
            email_newsletter: rawData.email_newsletter ?? false,
            oep_newsletter: rawData.oep_newsletter ?? false,
            research_participation: rawData.research_participation ?? false,
            personalized_support: rawData.personalized_support ?? false,
            bluesky_dm: rawData.bluesky_dm ?? false,
            mastodon_dm: rawData.mastodon_dm ?? false,
            // Pas de valeur par défaut : absent = aucune ligne (partage par défaut, effectiveFeedConsent).
            feed: rawData.feed
          },
          // Origine de la ligne active et date de « sheet vue » (la sheet d'information de l'app
          // s'ouvre tant que seenAt est null, 131).
          feedState: { origin: rawData.feedOrigin, seenAt: rawData.feedSeenAt ?? null }
        };
        
        setData(newsletterData);
        setIsLoaded(true);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err : new Error('Failed to load newsletter data'));
      } finally {
        setIsLoading(false);
      }
    };

    loadData();
  }, [loadSeq]);

  /**
   * Un consentement, mise à jour optimiste : l'état revient à sa valeur précédente si la route
   * refuse, et le `code` est rendu (écrans v3).
   */
  const setConsent = async (type: ConsentType, value: boolean, origin?: ConsentOrigin): Promise<ConsentUpdateResult> => {
    // `feed` peut valoir undefined (jamais répondu) : on rend exactement la valeur d'avant, pas
    // l'inverse de celle demandée.
    let previous: boolean | undefined;
    let captured = false;
    setData(prev => {
      previous = prev.consents[type];
      captured = true;
      return { ...prev, consents: { ...prev.consents, [type]: value } };
    });

    const result = await postNewsletterConsents([origin ? { type, value, origin } : { type, value }], data.email);
    if (!result.ok) {
      setData(prev => ({ ...prev, consents: { ...prev.consents, [type]: captured ? consentAfterWrite(previous, value, false) : !value } }));
      setError(new Error(`Failed to update ${type}`));
      return result;
    }
    // Une écriture `feed` (sheet ou Réglages) est une réponse de la personne : elle vaut « vue »
    // (131) ; l'origine de la ligne active suit.
    if (type === 'feed') {
      setData(prev => ({
        ...prev,
        feedState: {
          origin: origin ?? 'settings',
          seenAt: prev.feedState.seenAt ?? new Date().toISOString(),
        },
      }));
    }
    return result;
  };

  /**
   * La sheet d'information du partage des posts a été vue, interrupteur laissé tel quel (131) :
   * aucun consentement écrit. Succès → `seenAt` posé, la sheet se ferme.
   */
  const markFeedNoticeSeen = async (): Promise<ConsentUpdateResult> => {
    const result = await postFeedNoticeSeen();
    if (!result.ok) {
      setError(new Error('Failed to mark the feed notice seen'));
      return result;
    }
    setData(prev => ({
      ...prev,
      feedState: { ...prev.feedState, seenAt: prev.feedState.seenAt ?? new Date().toISOString() },
    }));
    return result;
  };

  /**
   * Un consentement et l'email ensemble (abonnement à une newsletter sans email connu) : la route
   * enregistre l'email quel que soit le consentement. Même principe que setConsent.
   */
  const setConsentWithEmail = async (type: ConsentType, value: boolean, email: string): Promise<ConsentUpdateResult> => {
    let previous: NewsletterData | undefined;
    setData(prev => {
      previous = prev;
      return { ...prev, email, consents: { ...prev.consents, [type]: value } };
    });

    const result = await postNewsletterConsents([{ type, value }], email);
    if (!result.ok) {
      if (previous) setData(previous);
      setError(new Error(`Failed to update ${type} with email`));
    }
    return result;
  };

  /** Newsletter de la plateforme et email ensemble. */
  const setEmailNewsletter = (email: string, subscribe: boolean) => setConsentWithEmail('email_newsletter', subscribe, email);

  /**
   * Update a single consent value
   */
  const updateConsent = async (type: ConsentType, value: boolean) => (await setConsent(type, value)).ok;

  /**
   * Update email and newsletter consent together
   */
  const updateEmailWithNewsletter = async (email: string, subscribeToNewsletter: boolean) =>
    (await setEmailNewsletter(email, subscribeToNewsletter)).ok;

  /**
   * Update multiple consents at once with optional email
   */
  const updateMultipleConsents = async (consents: { type: ConsentType, value: boolean }[], email?: string) => {
    try {
      // Optimistic update
      setData(prev => ({
        ...prev,
        email: email || prev.email,
        consents: {
          ...prev.consents,
          ...Object.fromEntries(consents.map(({ type, value }) => [type, value]))
        }
      }));

      const success = await updateNewsletterConsents(consents, email);

      if (!success) {
        // Revert on failure
        setData(prev => ({
          ...prev,
          email: prev.email,
          consents: { ...prev.consents }
        }));
        throw new Error('Failed to update consents');
      }
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Failed to update consents'));
      return false;
    }
    return true;
  };

  // Helper getters for common consents
  const getConsent = (type: ConsentType) => data?.consents?.[type] ?? false;

  return {
    email: data?.email,
    consents: data?.consents ?? {
      email_newsletter: false,
      oep_newsletter: false,
      research_participation: false,
      personalized_support: false,
      bluesky_dm: false,
      mastodon_dm: false
    },
    /** F13 : origine de la ligne `feed` active et date de « sheet vue ». */
    feedState: data?.feedState ?? { origin: undefined, seenAt: null },
    isLoading,
    isLoaded,
    error,
    /** Le code de la lecture en échec ; `reload` la refait. */
    loadError,
    reload,
    updateConsent,
    updateEmailWithNewsletter,
    setConsent,
    markFeedNoticeSeen,
    setConsentWithEmail,
    setEmailNewsletter,
    updateMultipleConsents,
    // Common consent getters
    hqxNewsletter: getConsent('email_newsletter'),
    oepAccepted: getConsent('oep_newsletter'),
    researchAccepted: getConsent('research_participation'),
    personalizedSupport: getConsent('personalized_support'),
    blueskyDm: getConsent('bluesky_dm'),
    mastodonDm: getConsent('mastodon_dm'),
  };
}

export type { ConsentType };
