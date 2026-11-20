'use client';

import type { ReactNode } from 'react';
import { DeveloperTag } from '@/components/v3/relations/DeveloperTag';
import { ProfileSheetContent } from '@/components/v3/relations/ProfileSheet';
import type { MyNetworkItem } from '@/lib/types/myNetwork';

/*
 * Easter egg (proposition) : la carte de profil du compte qui a codé l'application dit
 * « Développeuse de l'application » à la place de sa communauté. Données fictives : ni le nom ni
 * les comptes réels (dépôt public).
 */

const noop = () => undefined;

function item(overrides: Partial<MyNetworkItem> & Pick<MyNetworkItem, 'id'>): MyNetworkItem {
  return {
    name: 'Prof. Martin',
    avatarUrl: null,
    community: 1,
    relation: 'mutual',
    accounts: [
      { network: 'mastodon', accountId: '1', handle: 'martin', instance: 'piaille.fr', followedViaGps: false },
      { network: 'bluesky', accountId: 'did:plc:x', handle: 'martin.bsky.social', instance: null, followedViaGps: false },
    ],
    follow: null,
    becameFollowableAt: null,
    commonRelations: null,
    ...overrides,
  };
}

const DEVELOPER = {
  name: 'La développeuse',
  community: 2,
  accounts: [
    { network: 'mastodon', accountId: '2', handle: 'dev', instance: 'piaille.fr', followedViaGps: false },
    { network: 'bluesky', accountId: 'did:plc:dev', handle: 'dev.bsky.social', instance: null, followedViaGps: false },
  ],
} satisfies Partial<MyNetworkItem>;

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

function Sheet({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-[412px] rounded-t-sheet bg-surface p-8 text-title shadow-sheet">{children}</div>;
}

export function EasterEggParts() {
  return (
    <div className="flex flex-col gap-8">
      <Demo label="DeveloperTag — les deux looks">
        <div className="flex flex-wrap items-center gap-3 rounded-t-sheet bg-surface p-6">
          <DeveloperTag look="solid" />
          <DeveloperTag look="code" />
        </div>
      </Demo>

      <Demo
        label="Avant — une carte ordinaire"
        note="Pour comparer : l’étiquette de communauté et celle de sous-communauté, toutes deux des boutons qui ouvrent leur fiche."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'egg-before' })} subCommunity="1.1" onOpenCommunity={noop} onOpenSubCommunity={noop} />
        </Sheet>
      </Demo>

      <Demo
        label="Look A — solid"
        note="Forme et police de l’étiquette de communauté, à la couleur de la marque : aucune teinte de communauté, pour qu’on ne la prenne pas pour une communauté de plus. Elle ne s’ouvre pas : pas de fiche derrière. La sous-communauté disparaît aussi."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'egg-solid', ...DEVELOPER })} subCommunity="2.1" onOpenCommunity={noop} appDeveloper="solid" />
        </Sheet>
      </Demo>

      <Demo
        label="Look B — code"
        note="La police mono de l’app et l’icône Phosphor Code (</>) : le clin d’œil au métier se voit avant même de lire."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'egg-code', ...DEVELOPER })} subCommunity="2.1" onOpenCommunity={noop} appDeveloper="code" />
        </Sheet>
      </Demo>

      <Demo
        label="Look B — à suivre, avec « Suivre »"
        note="Elle vous suit, vous ne la suivez pas encore : l’étiquette ne change rien au reste de la carte."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'egg-follow', ...DEVELOPER, relation: 'follows_you' })} onFollow={noop} appDeveloper="code" />
        </Sheet>
      </Demo>

      <p className="font-body text-caption leading-copy">
        Pas encore branché sur les écrans. Le compte se reconnaîtra à son identifiant fixe (le DID Bluesky, le compte Mastodon complet
        pseudo@instance), jamais au pseudo seul, que n’importe qui peut prendre sur une autre instance ou récupérer une fois libéré sur
        Bluesky. Les identifiants viendront de l’environnement, pas du code.
      </p>
    </div>
  );
}
