'use client';

import { ReactNode, useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, Network } from 'lucide-react';

type SheetTab = 'accounts' | 'stats';

interface ModeButton {
  key: string;
  label: string;
  active: boolean;
  onClick: () => void;
  className: string;
  inactiveClassName: string;
}

interface MobileReconnectSheetProps {
  modeButtons: ModeButton[];
  canFetchPersonalData: boolean;
  personalNetworkViewMode: 'off' | 'all' | 'followings' | 'followers' | 'effective';
  showFollowing: boolean;
  showFollowers: boolean;
  followerNodesFromHashesCount: number;
  followerPanel: ReactNode;
  statsPanel: ReactNode;
  discoverPanel: ReactNode;
  lassoPanel: ReactNode;
  accountsPanel: ReactNode;
}

export function MobileReconnectSheet({
  modeButtons,
  canFetchPersonalData,
  personalNetworkViewMode,
  showFollowing,
  showFollowers,
  followerNodesFromHashesCount,
  followerPanel,
  statsPanel,
  discoverPanel,
  lassoPanel,
  accountsPanel,
}: MobileReconnectSheetProps) {
  const [isExpanded, setIsExpanded] = useState(true);
  const isDiscoverMode = personalNetworkViewMode === 'off';
  const initialTab = useMemo<SheetTab>(() => {
    if (personalNetworkViewMode !== 'off') {
      return 'accounts';
    }
    return 'stats';
  }, [personalNetworkViewMode]);
  const [activeTab, setActiveTab] = useState<SheetTab>(initialTab);

  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 px-3 pt-3">
        <div className="pointer-events-auto rounded-2xl border border-white/10 bg-slate-900/88 p-2 shadow-xl backdrop-blur-md">
          <div className="grid grid-cols-3 gap-2">
            {modeButtons.map((button) => (
              <button
                key={button.key}
                type="button"
                onClick={button.onClick}
                className={`rounded-xl border px-3 py-2 text-[11px] font-medium transition-colors ${
                  button.active ? button.className : button.inactiveClassName
                }`}
              >
                {button.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 px-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
        <div className="pointer-events-auto overflow-hidden rounded-t-3xl border border-white/10 bg-slate-950/94 shadow-2xl backdrop-blur-xl">
          <button
            type="button"
            onClick={() => setIsExpanded((current) => !current)}
            className="flex w-full items-center justify-between gap-3 border-b border-white/10 px-4 py-3 text-left"
          >
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-[0.24em] text-slate-500">Mobile controls</div>
              <div className="mt-1 text-sm font-medium text-white">
                {isDiscoverMode ? 'Discover' : activeTab === 'accounts' ? 'Accounts' : 'Stats'}
              </div>
            </div>
            <div className="flex items-center gap-2 text-slate-400">
              <span className="rounded-full border border-white/10 bg-white/5 px-2 py-1 text-[10px]">
                {isExpanded ? 'Collapse' : 'Expand'}
              </span>
              {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
            </div>
          </button>

          {!isDiscoverMode ? (
            <div className="border-b border-white/10 px-3 py-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('accounts')}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-[11px] font-medium transition-colors ${
                    activeTab === 'accounts'
                      ? 'border-amber-400/30 bg-amber-500/10 text-amber-100'
                      : 'border-white/10 bg-white/5 text-slate-300'
                  }`}
                >
                  <Network className="h-3.5 w-3.5" />
                  Accounts
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('stats')}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-[11px] font-medium transition-colors ${
                    activeTab === 'stats'
                      ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-100'
                      : 'border-white/10 bg-white/5 text-slate-300'
                  }`}
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  Stats
                </button>
              </div>
            </div>
          ) : null}

          {isExpanded ? (
            <div className="max-h-[68vh] overflow-y-auto px-2 pb-2 pt-2">
              {isDiscoverMode ? (
                <div className="space-y-2">
                  {!canFetchPersonalData ? discoverPanel : lassoPanel}
                </div>
              ) : null}

              {!isDiscoverMode && activeTab === 'accounts' ? (
                <div className="space-y-2">
                  {showFollowing ? accountsPanel : (
                    <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-5 text-center text-sm text-slate-400">
                      Switch to the followings view to manage accounts.
                    </div>
                  )}
                </div>
              ) : null}

              {!isDiscoverMode && activeTab === 'stats' ? (
                <div className="space-y-2">
                  {statsPanel}
                  {showFollowers && followerNodesFromHashesCount > 0 ? followerPanel : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
