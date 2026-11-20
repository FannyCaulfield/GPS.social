import { Butterfly, LinkedinLogo, MastodonLogo, TwitterLogo, YoutubeLogo, type Icon } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';
import { ONBOARDING_NETWORKS, type OnboardingNetworkId } from '@/lib/onboarding/networks';

/**
 * Icône d'un réseau dans une ligne des Réglages, 20px, couleur du texte. La maquette dessine des
 * icônes au trait (X, Bluesky, Mastodon, LinkedIn, YouTube) : Phosphor. Eurosky et Fediverse n'y
 * sont pas : on reprend la forme de leur logo de networks.ts (masque), dans la même couleur.
 */
const PHOSPHOR: Partial<Record<OnboardingNetworkId, Icon>> = {
  twitter: TwitterLogo,
  bluesky: Butterfly,
  mastodon: MastodonLogo,
  linkedin: LinkedinLogo,
  youtube: YoutubeLogo,
};

export function SettingsNetworkIcon({ id }: { id: OnboardingNetworkId }) {
  const Glyph = PHOSPHOR[id];
  if (Glyph) return <Glyph aria-hidden="true" focusable="false" size={24} />;

  const icon = ONBOARDING_NETWORKS.find((network) => network.id === id)?.icon;
  if (icon?.kind !== 'image') return null;
  const mask = `url(${icon.src.src}) center / contain no-repeat`;
  const style: CSSProperties = { mask, WebkitMask: mask };
  return <span aria-hidden="true" className="block size-5 bg-current" style={style} />;
}
