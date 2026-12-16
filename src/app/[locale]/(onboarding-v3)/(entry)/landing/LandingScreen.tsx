'use client';

import Image from 'next/image';
import type { ComponentProps, CSSProperties } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PublicLinks } from '@/components/v3/about/PublicLinks';
import { LogoSvgImage } from '@/components/v3/Logo';
import { MigrationBanner } from '@/components/v3/MigrationBanner';
import { useInvitationArrival } from '@/components/v3/invite/useInvitationArrival';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import { Link, useRouter } from '@/i18n/navigation';
import { V3_NETWORK_PATH, V3_PUBLIC_MAP_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';
// Importées et non désignées par URL : voir la note sur les logos dans BottomCard.
import checkIcon from '@/../public/v3/icons/check.svg';
import networksDark from '@/../public/v3/landing/networks-dark.svg';
import networksLight from '@/../public/v3/landing/networks-light.svg';
import { OnboardingShell, Stage, fluid } from '../../OnboardingShell';
import { LandingStats } from './LandingStats';

/**
 * « Explorer incognito » sans préchargement (15/12/2026) : chaque vue de la Landing faisait rendre
 * `/discover` par le serveur, rarement ouverte ensuite.
 */
function LinkWithoutPrefetch(props: ComponentProps<typeof Link>) {
  return <Link {...props} prefetch={false} />;
}

const BENEFIT_KEYS = ['network', 'communities', 'contents'] as const;

// Le haut de la maquette, du bord de l'écran au sommet du bloc Stats : 412 × 266.
const STAGE_WIDTH = 412;
const STAGE_HEIGHT = 266;

// Tailles fluides de la sheet : la maquette sur un grand écran, compactes sur un petit, en continu
// (voir `fluid`). Les tailles de texte restent bornées par les tokens ; la pente reprend leur valeur.
const SHEET_VARS = {
  '--landing-gap': fluid(16, 28),
  '--landing-list-gap': fluid(8, 16),
  '--landing-cta-gap': fluid(4, 12),
  '--landing-cta-py': fluid(12, 18),
  '--landing-stats-gap': fluid(12, 32),
  '--landing-title': fluid(22, 32, { min: 'var(--text-heading)', max: 'var(--text-display)' }),
  '--landing-benefit': fluid(14, 16, { min: 'var(--text-label)', max: 'var(--text-body)' }),
} as CSSProperties;

/**
 * Écran 1 — Landing. Figma 1:3400 (dark) / 1:6911 (light).
 * Structure et responsive : OnboardingShell (flux CSS, aucune mesure, aucun palier par appareil).
 * Ici : la scène du haut (icônes de réseaux + logo, aux coordonnées de la maquette), le bloc Stats
 * à sa taille naturelle, et le contenu de la sheet.
 */
export function LandingScreen() {
  const t = useTranslations('landing');
  const router = useRouter();
  // L'arrivée par le lien d'une invitation (10/12) : `landing_via_invitation`, le paramètre retiré.
  useInvitationArrival();

  return (
    <div style={SHEET_VARS}>
      <OnboardingShell
        sheetLabel={t('sheetLabel')}
        // OpenPortability devient gps.social, jusqu'à la croix (20/11 ; `migrationBanner.ts`).
        banner={<MigrationBanner />}
        decor={
          <>
            {/* La scène est une image : le nom de la marque est porté par ce titre. */}
            <h1 className="sr-only">{t('logoLabel')}</h1>
            <Stage width={STAGE_WIDTH} height={STAGE_HEIGHT}>
              {/* Group 8 : 385×228 posé en (8, 53). Il dépasse sous la scène, derrière le verre des Stats, comme sur la maquette. */}
              <image
                href={networksLight.src}
                x={8}
                y={53}
                width={networksLight.width}
                height={networksLight.height}
                className="[[data-theme=dark]_&]:hidden"
              />
              <image
                href={networksDark.src}
                x={8}
                y={53}
                width={networksDark.width}
                height={networksDark.height}
                className="hidden [[data-theme=dark]_&]:inline"
              />
              {/* Boîte de l'export du logo : (52, 105) en light, (52, 118) en dark. */}
              <LogoSvgImage x={52} y={105} yDark={118} />
            </Stage>
          </>
        }
        aside={<LandingStats className="relative px-[13px] pb-(--landing-stats-gap)" />}
      >
        <div className="flex flex-col gap-(--landing-gap)">
          <h2 className="text-center font-display text-(length:--landing-title) leading-[normal] text-title">{t('title')}</h2>

          <ul className="flex flex-col gap-(--landing-list-gap)">
            {BENEFIT_KEYS.map((key) => (
              <li key={key} className="flex items-center gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-pill bg-interactive" aria-hidden="true">
                  <Image src={checkIcon.src} alt="" width={checkIcon.width} height={checkIcon.height} />
                </span>
                <span className="font-body text-(length:--landing-benefit) font-medium leading-[normal] text-default">
                  {t(`benefits.${key}`)}
                </span>
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-(--landing-cta-gap)">
            <PrimaryButton
              fullWidth
              style={{ paddingBlock: 'var(--landing-cta-py)' }}
              onClick={() => {
                trackUmami('onboarding_intro_calculate_click');
                router.push(V3_NETWORK_PATH);
              }}
            >
              {t('cta')}
              <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
            </PrimaryButton>
            <div className="flex justify-center">
              <TextLink
                as={LinkWithoutPrefetch}
                href={V3_PUBLIC_MAP_PATH}
                className="text-body! no-underline!"
                onClick={() => trackUmami('onboarding_intro_incognito_click')}
              >
                {t('incognito')}
                {/* La maquette écrit « → » dans le texte ; Fragment Mono le rend en flèche longue. */}
                <ArrowRight aria-hidden="true" focusable="false" className="size-4" />
              </TextLink>
            </div>
          </div>

          {/* Les pages sans compte (Fanny, 26/11) : Soutenir, Confidentialité, Mentions légales, côte à côte —
              à la place du lien seul vers la politique de confidentialité (20/11, vérification de Google pour
              l'app OAuth de YouTube : la page d'accueil doit y mener). Hors maquette. */}
          <PublicLinks from="landing" className="text-subtle" />
        </div>
      </OnboardingShell>
    </div>
  );
}
