'use client';

import { UserPlus } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { FeedComposeSheetContent, type ComposeSlots } from '@/components/v3/feed/FeedComposeSheet';
import { InviteBannerContent, InviteRailEntry, InviteSettingsRow } from '@/components/v3/invite/InviteEntries';
import { InviteChoice, InviteElsewhere, InviteImageStatus, InviteSectionTitle, type InviteImageState } from '@/components/v3/invite/InviteSheetParts';
import { MeCardContent, type MeCardData } from '@/components/v3/map/MeCardSheet';
import { SettingsSection } from '@/components/v3/settings/SettingsSection';
import { defaultComposeLimits, type ComposeImageItem } from '@/hooks/useFeedCompose';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { INVITE_LINK, type InviteScope } from '@/lib/v3/invite';

/*
 * Inviter son réseau (10/12 ; état : docs/etat/ETAT_invitation.md ; esquisses du fichier « À voir avec
 * David », page 305:31) : la sheet Publier en mode invitation (mobile, desktop, sans réseau, image en
 * erreur, le choix), l'image (A1, A4, sans photo, sans sous-communauté à moi, hors de la carte, nom très
 * long — dessinées par /api/dev/invite-image sur des données fictives), le bandeau, les entrées.
 * Rien n'est publié ni partagé (les boutons d'« Ailleurs » marchent : copier, télécharger, ouvrir LinkedIn / X).
 */

const noop = () => undefined;
const imageUrl = (devCase: string) => `/api/dev/invite-image?case=${devCase}&lang=fr`;

const TEXT_COMMUNITY = `J’ai retrouvé 312 de mes contacts sur Bluesky et Mastodon grâce à gps.social, et ma place sur la carte des communautés : « Écologie ». Faites de même, ça prend une minute ➡️ ${INVITE_LINK}`;
const TEXT_SUB = `J’ai retrouvé 312 de mes contacts sur Bluesky et Mastodon grâce à gps.social, et ma place sur la carte des communautés : « Océans et biodiversité », dans « Écologie ». Faites de même, ça prend une minute ➡️ ${INVITE_LINK}`;
const ALT = 'Ma place sur la carte de gps.social : au centre de la communauté « Écologie », dans « Océans et biodiversité ». 312 contacts retrouvés sur Bluesky et Mastodon.';

function image(devCase: string): ComposeImageItem {
  return { id: devCase, previewUrl: imageUrl(devCase), status: 'ready', blob: null, width: 1200, height: 675, alt: ALT };
}

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

type SheetDemoProps = {
  desktop?: boolean;
  networks?: FeedPlatform[];
  hasSub?: boolean;
  state?: InviteImageState;
  scope?: InviteScope;
};

/** La sheet posée à plat, avec son état (le choix se touche ; rien ne part). */
function InviteSheetDemo({ desktop = false, networks = ['bluesky', 'mastodon'], hasSub = true, state, scope: initialScope = 'community' }: SheetDemoProps) {
  const [scope, setScope] = useState<InviteScope>(initialScope);
  const [text, setText] = useState(initialScope === 'sub' ? TEXT_SUB : TEXT_COMMUNITY);
  const imageState: InviteImageState = state ?? { status: 'ready', file: new File([], 'gps-social-invitation.png') };
  const noNetwork = networks.length === 0;
  const linked = { bluesky: networks.includes('bluesky'), mastodon: networks.includes('mastodon') };
  const slots: ComposeSlots = {
    title: 'Inviter mon réseau',
    icon: UserPlus,
    intro: noNetwork ? 'Vous n’avez relié ni Bluesky ni Mastodon : envoyez l’invitation par vos autres applis.' : undefined,
    wideImages: true,
    hidePublish: noNetwork,
    aboveImages: (
      <div className="flex flex-col gap-3">
        {noNetwork && !hasSub ? null : <InviteSectionTitle>Partager</InviteSectionTitle>}
        {hasSub ? (
          <InviteChoice
            scope={scope}
            onChoose={(next) => {
              setScope(next);
              setText(next === 'sub' ? TEXT_SUB : TEXT_COMMUNITY);
            }}
          />
        ) : null}
        <InviteImageStatus state={imageState} onRetry={noop} />
      </div>
    ),
    belowImages: <InviteElsewhere text={text} file={null} desktop={desktop} primary={noNetwork} />,
  };
  return (
    <div className={clsx('v3-sheet flex flex-col overflow-hidden rounded-sheet bg-surface shadow-sheet', desktop ? 'w-[600px]' : 'w-full max-w-[412px]')}>
      <FeedComposeSheetContent
        available={networks}
        limits={defaultComposeLimits(linked)}
        text={text}
        networks={networks}
        published={{}}
        images={imageState.status === 'ready' ? [image(scope === 'sub' ? 'a4' : 'a1')] : []}
        imageError={null}
        blocker={null}
        status={{ kind: 'editing' }}
        onTextChange={setText}
        onToggleNetwork={noop}
        onAddFiles={noop}
        onRemoveImage={noop}
        onAltChange={noop}
        onPublish={noop}
        onCancel={noop}
        onRetry={noop}
        onReconnect={noop}
        onOpenPost={noop}
        onResultClose={noop}
        slots={slots}
      />
    </div>
  );
}

export const ME_CARD: MeCardData = {
  community: 3,
  sub: '3.1',
  source: 'node',
  relations: 503,
  found: 312,
  truncated: false,
  following: { rows: [{ community: 3, count: 220, found: 160 }, { community: 1, count: 120, found: 80 }], others: { count: 163, found: 72 } },
  followers: null,
};

/** Une entrée de la barre desktop, à la forme de `DesktopRail` (classes recopiées pour la vitrine). */
function railEntry(active: boolean) {
  return clsx(
    'flex h-[62px] w-[84px] flex-col items-center justify-start gap-1 rounded-field pt-2 font-body text-micro leading-[normal] whitespace-nowrap',
    active ? 'bg-brand text-on-brand' : 'text-on-bg hover:bg-interactive/8',
  );
}

export function InviteParts() {
  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col gap-4">
        <h4 className="font-display text-label uppercase">L’image : la galaxie (PNG 1200 × 675, next/og)</h4>
        <div className="grid gap-6 desktop:grid-cols-2">
          {[
            ['a1', 'Ma communauté : la galaxie, ma photo à ma place, « Moi · ma sous-communauté »'],
            ['a4', 'Ma sous-communauté de près, « dans « la communauté » »'],
            ['a1_nophoto', 'Sans photo : « Moi » dans le cercle, l’étiquette garde la sous-communauté'],
            ['a1_nosub', 'Sans sous-communauté à moi (posé d’après mes abonnements), sans chiffre (moins de 10)'],
            ['outside', 'Hors de la carte : les communautés autour du logo'],
            ['outside_nocount', 'Hors de la carte, sans chiffre'],
            ['long', 'Noms très longs : titre sur deux lignes, légendes coupées, une légende qui ne tient pas retirée'],
          ].map(([devCase, label]) => (
            <Demo key={devCase} label={label}>
              {/* eslint-disable-next-line @next/next/no-img-element -- l'image telle que la route la rend. */}
              <img src={imageUrl(devCase)} alt="" width={1200} height={675} className="h-auto w-full rounded-card" />
            </Demo>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h4 className="font-display text-label uppercase">La sheet Publier en mode invitation</h4>
        <div className="flex flex-wrap items-start gap-8">
          <Demo label="C — mobile, le choix, Bluesky et Mastodon liés" note="Le choix change l’image, sa description et le texte (sauf un texte retouché).">
            <InviteSheetDemo />
          </Demo>
          <Demo label="C — sur « Ma sous-communauté »">
            <InviteSheetDemo scope="sub" />
          </Demo>
          <Demo label="D — sans Bluesky ni Mastodon" note="« Ailleurs » seul : « Partager… » (le partage du téléphone) et « Copier le texte et le lien » ; sans partage natif, les boutons du desktop.">
            <InviteSheetDemo networks={[]} />
          </Demo>
          <Demo label="Sans sous-communauté : pas de choix">
            <InviteSheetDemo hasSub={false} networks={['mastodon']} />
          </Demo>
          <Demo label="L’image en erreur : le post reste possible, le code affiché">
            <InviteSheetDemo state={{ status: 'error', code: 'ERR_SRV_INTERNAL' }} />
          </Demo>
          <Demo label="L’image qui se dessine">
            <InviteSheetDemo state={{ status: 'loading' }} />
          </Demo>
          <Demo label="L’image retirée">
            <InviteSheetDemo state={{ status: 'removed', file: null }} />
          </Demo>
        </div>
        <Demo label="E — desktop (sheet centrée, 600 px) : copier, télécharger, LinkedIn, X">
          <InviteSheetDemo desktop />
        </Demo>
      </section>

      <section className="flex flex-col gap-4">
        <h4 className="font-display text-label uppercase">Le bandeau (G) et les entrées (F1, F2, F3)</h4>
        <Demo label="G — le bandeau, une seule fois" note="À la visite qui suit celle où Communauté, Feeds et Relations ont été vus ; jamais avec celui de l’avis beta.">
          <div className="w-full max-w-[380px]">
            <InviteBannerContent onOpen={noop} onClose={noop} />
          </div>
        </Demo>
        <div className="flex flex-wrap items-start gap-8">
          <Demo label="F1 — Réglages › À propos, au-dessus de « Soutenir GPS.social »">
            <div className="w-[412px]">
              <SettingsSection title="À propos">
                <InviteSettingsRow onOpen={noop} />
              </SettingsSection>
            </div>
          </Demo>
          <Demo label="F2 — barre de gauche desktop, au-dessus de « Soutenir »">
            <div className="flex w-[88px] justify-center rounded-card bg-rail py-3">
              <InviteRailEntry entryClassName={railEntry} onOpen={noop} />
            </div>
          </Demo>
          <Demo label="F3 — carte « Vous êtes ici » : « Partager ma position » en haut">
            <div className="v3-sheet w-full max-w-[412px] rounded-t-sheet bg-surface p-8 shadow-sheet">
              <MeCardContent data={ME_CARD} onClose={noop} onOpenCommunity={noop} onOpenSub={noop} onSeeRelations={noop} onShare={noop} />
            </div>
          </Demo>
        </div>
      </section>
    </div>
  );
}
