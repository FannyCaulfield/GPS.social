'use client';

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { GraphNode } from '@/lib/types/graph';
import { LassoConnection, LassoStats } from '@/hooks/usePersonalNetwork';
import { quantico } from '@/app/fonts/plex';
import { 
  Lasso,
  X,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Users,
  Loader2,
  ExternalLink,
  Check,
  Zap,
  CheckCircle,
  Clock,
  Search,
  MapPin,
} from 'lucide-react';

// Helper to create a hash from coordinates (same as useFollowersCoordinates)
function coordHash(x: number, y: number): string {
  return `${x.toFixed(6)}_${y.toFixed(6)}`;
}

// Community labels mapping
const COMMUNITY_LABELS: Record<number, string> = {
  0: 'Gaming / Esports',
  1: 'Science / Environment',
  2: 'Sports / Business',
  3: 'Journalism / International',
  4: 'Entertainment / LGBTQ+',
  5: 'Spanish Media',
  6: 'French Media',
  7: 'Science / Research',
  8: 'Adult Content',
  9: 'Music / Art',
};

// Helper to build Mastodon profile URL from handle
function getMastodonProfileUrl(handle: string): string | null {
  // Handle format: @username@instance.social or username@instance.social
  const cleanHandle = handle.startsWith('@') ? handle.slice(1) : handle;
  const parts = cleanHandle.split('@');
  if (parts.length === 2) {
    const [username, instance] = parts;
    return `https://${instance}/@${username}`;
  }
  return null;
}

// Type for enriched node data from API
interface EnrichedNode {
  twitter_id: string;
  hash: string;
  label: string | null;
  x: number;
  y: number;
  community: number | null;
  tier: string | null;
  graph_label: string | null;
  node_type: string | null;
  bluesky_handle: string | null;
  mastodon_handle: string | null;
  mastodon_username: string | null;
  mastodon_instance: string | null;
  has_follow_bluesky: boolean;
  has_follow_mastodon: boolean;
}

type TabType = 'search' | 'found' | 'connected';
type DiscoverInteractionTab = 'search' | 'lasso' | 'community';

// Search result type
interface SearchResult {
  twitter_id: string;
  display_label: string;
  description: string | null;
  hash: string;
  x: number;
  y: number;
  community: number | null;
  bluesky_handle: string | null;
  mastodon_handle: string | null;
}

// Migration result type for progress panel
interface MigrationResult {
  bluesky: { succeeded: number; failed: number; failures: { handle: string; error: string }[] } | null;
  mastodon: { succeeded: number; failed: number; failures: { handle: string; error: string }[] } | null;
}

type SelectionContext = 'none' | 'node' | 'community' | 'lasso';

function getSelectionContext({
  selectionSummary,
  manualSelectedHash,
  lassoMembersCount,
}: {
  selectionSummary: FloatingLassoSelectionPanelProps['selectionSummary'];
  manualSelectedHash: string | null;
  lassoMembersCount: number;
}): SelectionContext {
  if (selectionSummary?.sourceLabel === 'Community selection' && selectionSummary.selectedCount > 0) {
    return 'community';
  }

  if (selectionSummary?.sourceLabel === 'Lasso selection' && selectionSummary.selectedCount > 0) {
    return 'lasso';
  }

  if (manualSelectedHash || selectionSummary?.sourceLabel === 'Node selection' || selectionSummary?.sourceLabel === 'Search selection') {
    return 'node';
  }

  if (lassoMembersCount > 0) {
    return 'lasso';
  }

  return 'none';
}

interface FloatingLassoSelectionPanelProps {
  lassoMembers: GraphNode[];
  onClearSelection: () => void;
  manualSelectedHash?: string | null;
  onClearManualSelection?: () => void;
  communityColors: string[];
  session?: {
    user?: {
      id?: string;
      bluesky_username?: string | null;
      mastodon_username?: string | null;
    };
  } | null;
  onShowLoginModal?: () => void;
  // Lasso connections from usePersonalNetwork
  lassoStats?: LassoStats | null;
  lassoCompleted?: LassoConnection[];
  lassoLoading?: boolean;
  onRefreshLassoStats?: () => void;
  onTabChange?: (tab: 'found' | 'connected') => void;
  // Callbacks for progress panel integration
  onMigrationStart?: (breakdown: { bluesky: number; mastodon: number }, selectedCount: number) => void;
  onMigrationProgress?: (results: MigrationResult) => void;
  onMigrationComplete?: () => void;
  // Callback to show lasso help overlay (step 2 of intro)
  onShowLassoHelp?: () => void;
  // Callback to highlight a node on the graph (for search)
  onHighlightNode?: (node: { x: number; y: number; label: string; description: string | null; community: number | null }) => void;
  onSearchInputChange?: (query: string) => void;
  // View mode to show/hide search tab
  viewMode?: 'discover' | 'followings' | 'followers';
  // Labels version to trigger re-fetch when labels change (cross-client sync)
  labelsVersion?: number;
  selectionSummary?: {
    sourceLabel: string;
    communityId?: number | null;
    communityLabel?: string | null;
    selectedCount: number;
    seedLabel?: string | null;
  } | null;
  isLassoModeEnabled?: boolean;
  onToggleLassoMode?: () => void;
  isMobileBrushEnabled?: boolean;
  onToggleMobileBrushMode?: () => void;
  isCommunityModeEnabled?: boolean;
  onToggleCommunityMode?: () => void;
  inline?: boolean;
}

export function FloatingLassoSelectionPanel({
  lassoMembers,
  onClearSelection,
  manualSelectedHash = null,
  onClearManualSelection,
  communityColors,
  session,
  onShowLoginModal,
  lassoStats,
  lassoCompleted = [],
  lassoLoading = false,
  onRefreshLassoStats,
  onTabChange,
  onMigrationStart,
  onMigrationProgress,
  onMigrationComplete,
  onShowLassoHelp,
  onHighlightNode,
  onSearchInputChange,
  viewMode = 'discover',
  labelsVersion = 0,
  selectionSummary = null,
  isLassoModeEnabled = false,
  onToggleLassoMode,
  isMobileBrushEnabled = false,
  onToggleMobileBrushMode,
  isCommunityModeEnabled = false,
  onToggleCommunityMode,
  inline = false,
}: FloatingLassoSelectionPanelProps) {
  const fetchRequestIdRef = useRef(0);
  const [isExpanded, setIsExpanded] = useState(true);
  const [currentPage, setCurrentPage] = useState(0);
  const [enrichedNodes, setEnrichedNodes] = useState<EnrichedNode[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedAccounts, setSelectedAccounts] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<TabType>('search');
  const [mobileDiscoverTab, setMobileDiscoverTab] = useState<DiscoverInteractionTab>('search');
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const itemsPerPage = 50;

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedSearchResult, setSelectedSearchResult] = useState<SearchResult | null>(null);

  // Check if user has connected accounts
  const hasBluesky = !!session?.user?.bluesky_username;
  const hasMastodon = !!session?.user?.mastodon_username;
  const isLoggedIn = !!session?.user?.id;
  const capturedCount = selectionSummary?.selectedCount ?? lassoMembers.length;
  const connectedCount = lassoStats?.completed || 0;
  const selectionContext = useMemo<SelectionContext>(() => getSelectionContext({
    selectionSummary,
    manualSelectedHash,
    lassoMembersCount: lassoMembers.length,
  }), [lassoMembers.length, manualSelectedHash, selectionSummary]);
  const hasSelection = selectionContext !== 'none';
  const isBrushModeEnabled = isMobileViewport ? isMobileBrushEnabled : isLassoModeEnabled;

  // Set initial expanded state based on screen size
  useEffect(() => {
    const syncViewport = () => {
      const isMobile = window.innerWidth < 768;
      setIsMobileViewport(isMobile);
      setIsExpanded(true);
    };

    syncViewport();
    window.addEventListener('resize', syncViewport);

    return () => {
      window.removeEventListener('resize', syncViewport);
    };
  }, []);

  useEffect(() => {
    if (!isMobileViewport || viewMode !== 'discover') {
      return;
    }

    if (isCommunityModeEnabled) {
      setMobileDiscoverTab('community');
      return;
    }

    if (isBrushModeEnabled) {
      setMobileDiscoverTab('lasso');
      return;
    }

    setMobileDiscoverTab('search');
  }, [isBrushModeEnabled, isCommunityModeEnabled, isMobileViewport, viewMode]);

  // Reset page and selection when members change
  useEffect(() => {
    setCurrentPage(0);
    setSelectedAccounts(new Set());
  }, [lassoMembers, manualSelectedHash]);

  // Auto-switch tabs based on data availability
  // - In discover mode with no lasso selection: show search tab
  // - Show Found tab if lasso has members
  // - Show Connected tab if found=0 and connected>0
  useEffect(() => {
    const foundCount = enrichedNodes.length;
    const hasLassoSelection =
      lassoMembers.length > 0 ||
      !!manualSelectedHash ||
      ((selectionSummary?.sourceLabel === 'Community selection' || selectionSummary?.sourceLabel === 'Lasso selection') && selectionSummary.selectedCount > 0);
    
    if (isLoading) return;
    
    // If in discover mode with no lasso selection, show search tab
    if (viewMode === 'discover' && !hasLassoSelection) {
      setActiveTab('search');
      return;
    }
    
    if (foundCount > 0) {
      setActiveTab('found');
      onTabChange?.('found');
    } else if (connectedCount > 0) {
      setActiveTab('connected');
      onTabChange?.('connected');
    }
  }, [enrichedNodes.length, isLoading, lassoCompleted?.length, onTabChange, viewMode, lassoMembers.length, manualSelectedHash, selectionSummary]);

  useEffect(() => {
    if (manualSelectedHash && viewMode === 'discover') {
      setActiveTab('found');
      setCurrentPage(0);
      onTabChange?.('found');
    }
  }, [manualSelectedHash, viewMode, onTabChange]);

  // Search function with debounce
  const handleSearch = useCallback(async (query: string) => {
    if (query.trim().length < 2) {
      setSearchResults([]);
      setSearchError(null);
      return;
    }

    setIsSearching(true);
    setSearchError(null);

    try {
      const response = await fetch(`/api/graph/search?q=${encodeURIComponent(query.trim())}&multiple=true&limit=8`);
      const data = await response.json();

      if (data.success) {
        setSearchResults(data.results || []);
      } else {
        setSearchResults([]);
        if (response.status === 404) {
          setSearchError('No users found');
        } else {
          setSearchError(data.error || 'Search failed');
        }
      }
    } catch (err) {
      console.error('Search error:', err);
      setSearchError('Search failed');
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  }, []);

  // Debounced search effect
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchQuery.trim().length >= 2) {
        handleSearch(searchQuery);
      } else {
        setSearchResults([]);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery, handleSearch]);

  // Handle selecting a search result
  const handleSelectSearchResult = useCallback((result: SearchResult) => {
    setSelectedSearchResult(result);
    onHighlightNode?.({
      x: result.x,
      y: result.y,
      label: result.display_label,
      description: result.description,
      community: result.community,
    });
  }, [onHighlightNode]);

  const setDiscoverInteractionTab = useCallback((tab: DiscoverInteractionTab) => {
    setMobileDiscoverTab(tab);

    if (tab === 'search') {
      if (isMobileViewport ? isMobileBrushEnabled : isLassoModeEnabled) {
        if (isMobileViewport) {
          onToggleMobileBrushMode?.();
        } else {
          onToggleLassoMode?.();
        }
      }
      if (isCommunityModeEnabled) {
        onToggleCommunityMode?.();
      }
      setActiveTab('search');
      return;
    }

    if (tab === 'lasso') {
      if (isMobileViewport) {
        if (!isMobileBrushEnabled) {
          onToggleMobileBrushMode?.();
        }
      } else if (!isLassoModeEnabled) {
        onToggleLassoMode?.();
      }
      if (isCommunityModeEnabled) {
        onToggleCommunityMode?.();
      }
      setActiveTab('found');
      return;
    }

    if (tab === 'community') {
      if (isMobileViewport ? isMobileBrushEnabled : isLassoModeEnabled) {
        if (isMobileViewport) {
          onToggleMobileBrushMode?.();
        } else {
          onToggleLassoMode?.();
        }
      }
      if (!isCommunityModeEnabled) {
        onToggleCommunityMode?.();
      }
      setActiveTab('found');
    }
  }, [isCommunityModeEnabled, isLassoModeEnabled, isMobileBrushEnabled, isMobileViewport, onToggleCommunityMode, onToggleLassoMode, onToggleMobileBrushMode]);

  // Fetch enriched node data from API when members change
  useEffect(() => {
    const hashes = new Set<string>();
    lassoMembers.forEach(member => {
      hashes.add(coordHash(member.x, member.y));
    });
    if (manualSelectedHash) {
      hashes.add(manualSelectedHash);
    }

    if (hashes.size === 0) {
      setEnrichedNodes([]);
      setError(null);
      return;
    }

    const fetchEnrichedNodes = async () => {
      const requestId = ++fetchRequestIdRef.current;
      setIsLoading(true);
      setError(null);

      try {
        if (
          selectionSummary?.sourceLabel === 'Community selection' &&
          selectionSummary.communityId !== null &&
          selectionSummary.communityId !== undefined
        ) {
          const response = await fetch(`/api/graph/community_discover?communityId=${selectionSummary.communityId}`);

          if (!response.ok) {
            throw new Error(`API error: ${response.status}`);
          }

          const data = await response.json();
          if (fetchRequestIdRef.current !== requestId) {
            return;
          }
          if (data.success && data.nodes) {
            setEnrichedNodes(data.nodes);
          } else {
            setEnrichedNodes([]);
          }
          return;
        }

        const hashList = Array.from(hashes);

        const batchSize = 1000;
        const batches: string[][] = [];

        for (let offset = 0; offset < hashList.length; offset += batchSize) {
          batches.push(hashList.slice(offset, offset + batchSize));
        }

        const batchResponses = await Promise.all(
          batches.map(async (batch) => {
            const response = await fetch('/api/migrate/lasso_found', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ hashes: batch }),
            });

            if (!response.ok) {
              throw new Error(`API error: ${response.status}`);
            }

            return response.json();
          })
        );

        const aggregatedNodesMap = new Map<string, EnrichedNode>();

        batchResponses.forEach((data) => {
          if (data.success && data.nodes) {
            (data.nodes as EnrichedNode[]).forEach((node) => {
              aggregatedNodesMap.set(node.hash, node);
            });
          }
        });

        const aggregatedNodes = Array.from(aggregatedNodesMap.values());

        if (fetchRequestIdRef.current !== requestId) {
          return;
        }

        setEnrichedNodes(aggregatedNodes);
        if (hashList.length !== aggregatedNodes.length) {
          console.warn(`⚠️ [LassoPanel] MISMATCH: ${hashList.length - aggregatedNodes.length} nodes lost between frontend and API`);
        }
      } catch (err) {
        if (fetchRequestIdRef.current !== requestId) {
          return;
        }
        console.error('Failed to fetch enriched nodes:', err);
        setError(err instanceof Error ? err.message : 'Failed to load data');
        setEnrichedNodes([]);
      } finally {
        if (fetchRequestIdRef.current === requestId) {
          setIsLoading(false);
        }
      }
    };

    fetchEnrichedNodes();
  }, [lassoMembers, manualSelectedHash, labelsVersion, selectionSummary]);

  // Paginate
  const paginatedNodes = useMemo(() => {
    const start = currentPage * itemsPerPage;
    return enrichedNodes.slice(start, start + itemsPerPage);
  }, [enrichedNodes, currentPage, itemsPerPage]);

  const totalPages = Math.ceil(enrichedNodes.length / itemsPerPage);
  const memberCount = enrichedNodes.length;

  // Toggle account selection
  const toggleAccount = useCallback((twitterId: string) => {
    setSelectedAccounts(prev => {
      const next = new Set(prev);
      if (next.has(twitterId)) {
        next.delete(twitterId);
      } else {
        next.add(twitterId);
      }
      return next;
    });
  }, []);

  // Select all accounts
  const selectAll = useCallback(() => {
    setSelectedAccounts(new Set(enrichedNodes.map(n => n.twitter_id)));
  }, [enrichedNodes]);

  // Deselect all accounts
  const deselectAll = useCallback(() => {
    setSelectedAccounts(new Set());
  }, []);

  // Handle follow action
  const handleFollow = useCallback(async (followAll: boolean) => {
    if (!isLoggedIn) {
      onShowLoginModal?.();
      return;
    }

    if (!hasBluesky && !hasMastodon) {
      onShowLoginModal?.();
      return;
    }

    const accountsToFollow = followAll 
      ? enrichedNodes 
      : enrichedNodes.filter((n: EnrichedNode) => selectedAccounts.has(n.twitter_id));

    if (accountsToFollow.length === 0) {
      setError('No accounts selected');
      return;
    }

    setIsFollowing(true);
    setError(null);

    // Calculate breakdown for progress panel
    // Count accounts that have handles for each platform AND are not already followed
    let blueskyCount = 0;
    let mastodonCount = 0;
    accountsToFollow.forEach((acc: EnrichedNode) => {
      const hasBlueskyHandle = !!acc.bluesky_handle;
      const hasMastodonHandle = !!(acc.mastodon_handle || acc.mastodon_username);
      
      // Only count if user has the platform connected AND account has handle AND not already followed
      if (hasBluesky && hasBlueskyHandle && !acc.has_follow_bluesky) blueskyCount++;
      if (hasMastodon && hasMastodonHandle && !acc.has_follow_mastodon) mastodonCount++;
    });
    
    // Notify parent that migration is starting
    onMigrationStart?.({ bluesky: blueskyCount, mastodon: mastodonCount }, accountsToFollow.length);

    try {
      // Send hashes instead of twitter_ids (RGPD-friendly)
      const hashesToFollow = accountsToFollow.map((acc: EnrichedNode) => acc.hash);
      
      const response = await fetch('/api/migrate/send_follow_lasso', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hashes: hashesToFollow,
        }),
      });

      const result = await response.json();

      // Check if reauth is required
      if (result.requiresReauth) {
        console.log('🔐 [LassoPanel] Reauth required for providers:', result.providers);
        onShowLoginModal?.();
        onMigrationComplete?.();
        return;
      }

      if (!response.ok) {
        throw new Error(result.error || `API error: ${response.status}`);
      }
      
      // Format results for progress panel
      const migrationResults: MigrationResult = {
        bluesky: result.bluesky ? {
          succeeded: result.bluesky.succeeded || 0,
          failed: result.bluesky.failed || 0,
          failures: result.bluesky.failures || []
        } : null,
        mastodon: result.mastodon ? {
          succeeded: result.mastodon.succeeded || 0,
          failed: result.mastodon.failed || 0,
          failures: result.mastodon.failures || []
        } : null
      };
      
      // Notify parent of progress
      onMigrationProgress?.(migrationResults);
      
      const totalSucceeded = (result.bluesky?.succeeded || 0) + (result.mastodon?.succeeded || 0);
      const totalFailed = (result.bluesky?.failed || 0) + (result.mastodon?.failed || 0);
            
      // Clear selection and refresh lasso stats after successful follow
      if (totalSucceeded > 0) {
        setSelectedAccounts(new Set());
        // Clear the lasso selection (this also clears the cookie)
        onClearSelection();
        // Refresh lasso stats to show new connections
        onRefreshLassoStats?.();
      }

    } catch (err) {
      console.error('Failed to follow accounts:', err);
      setError(err instanceof Error ? err.message : 'Failed to follow accounts');
      onMigrationComplete?.();
    } finally {
      setIsFollowing(false);
    }
  }, [isLoggedIn, hasBluesky, hasMastodon, enrichedNodes, selectedAccounts, onShowLoginModal, onRefreshLassoStats, onClearSelection, onMigrationStart, onMigrationProgress, onMigrationComplete]);

  const selectionBadgeLabel = useMemo(() => {
    if (selectionSummary?.sourceLabel === 'Community selection' && selectionSummary.selectedCount > 0) {
      return selectionSummary.communityLabel
        ? selectionSummary.communityLabel
        : selectionSummary.communityId !== null && selectionSummary.communityId !== undefined
        ? `Community ${selectionSummary.communityId}`
        : `${selectionSummary.selectedCount} nodes`;
    }

    if (selectionSummary?.sourceLabel === 'Lasso selection' && selectionSummary.selectedCount > 0) {
      return `${capturedCount} captured`;
    }

    if (manualSelectedHash) {
      return '1 highlighted node';
    }

    if (lassoMembers.length > 0) {
      return `${capturedCount} captured`;
    }

    return 'No selection';
  }, [capturedCount, lassoMembers.length, manualSelectedHash, selectionSummary]);

  const contextCardTitle = useMemo(() => {
    if (selectionSummary?.sourceLabel === 'Community selection' && selectionSummary.selectedCount > 0) {
      return selectionSummary.communityLabel
        ? selectionSummary.communityLabel
        : selectionSummary.communityId !== null && selectionSummary.communityId !== undefined
        ? `Community ${selectionSummary.communityId}`
        : 'Community selection';
    }

    if (selectionSummary?.sourceLabel === 'Lasso selection' && selectionSummary.selectedCount > 0) {
      return 'Lasso selection';
    }

    if (selectionSummary?.seedLabel) {
      return selectionSummary.seedLabel;
    }

    if (selectedSearchResult?.display_label) {
      return selectedSearchResult.display_label;
    }

    if (hasSelection) {
      return `${memberCount} accounts found`;
    }

    return viewMode === 'discover' ? 'Discover graph' : 'Selection tools';
  }, [hasSelection, memberCount, selectedSearchResult, selectionSummary, viewMode]);

  const contextCardDescription = useMemo(() => {
    if (selectionSummary?.sourceLabel === 'Community selection' && selectionSummary.selectedCount > 0) {
      return 'Tap empty space or clear selection to restore the full graph.';
    }

    if (selectionSummary?.sourceLabel === 'Lasso selection' && selectionSummary.selectedCount > 0) {
      return `${capturedCount} captured, ${memberCount} found, ${connectedCount} connected. Review the found accounts below or refine the selection.`;
    }

    if (manualSelectedHash && selectedSearchResult?.community !== null && selectedSearchResult?.community !== undefined) {
      return `Highlighted on graph in ${COMMUNITY_LABELS[selectedSearchResult.community] || `Community ${selectedSearchResult.community}`}.`;
    }

    if (lassoMembers.length > 0) {
      return `${capturedCount} captured, ${memberCount} found, ${connectedCount} connected. Review accounts, refine selection, or follow them.`;
    }

    if (viewMode === 'discover' && isCommunityModeEnabled) {
      return 'Community mode is active. Click a node to isolate its community, or click empty space to restore the full graph.';
    }

    if (viewMode === 'discover') {
      return 'Search for an account, click a node, or use the lasso to build a selection.';
    }

    return 'Use the selection tools below to inspect found and connected accounts.';
  }, [capturedCount, connectedCount, isCommunityModeEnabled, lassoMembers.length, manualSelectedHash, memberCount, selectedSearchResult, selectionSummary, viewMode]);

  const foundTabLabel = useMemo(() => {
    switch (selectionContext) {
      case 'community':
        return 'Members';
      case 'node':
        return 'Matches';
      case 'lasso':
        return 'Selection';
      default:
        return 'Found';
    }
  }, [selectionContext]);

  const connectedTabLabel = useMemo(() => {
    switch (selectionContext) {
      case 'community':
        return 'Connected';
      case 'node':
        return 'Already connected';
      case 'lasso':
        return 'Connected';
      default:
        return 'Connected';
    }
  }, [selectionContext]);
  const mobileSearchResults = useMemo(() => searchResults.slice(0, 3), [searchResults]);
  const mobileLassoResults = useMemo(() => enrichedNodes.slice(0, 3), [enrichedNodes]);
  const showMobileDiscoverTabs = isMobileViewport && viewMode === 'discover';

  return (
    <div 
      className={`${quantico.className} ${inline ? 'relative w-full' : 'absolute top-28 md:top-16 left-2 md:left-6 w-[45%] md:w-[22rem] z-30'} bg-slate-900/95 backdrop-blur-sm rounded border border-slate-700/50 shadow-xl overflow-hidden transition-all duration-300`}
      style={{ maxHeight: isExpanded ? (inline ? 'min(70vh, 32rem)' : '78vh') : '54px' }}
    >
      <div 
        className="px-4 py-3 border-b border-slate-700/50 flex items-center justify-between gap-3 hover:bg-slate-800/50"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-slate-700/60 bg-slate-800/70">
            <Lasso className="w-3.5 h-3.5 text-slate-300" />
          </div>
          <div className="min-w-0">
            <div className="text-[9px] uppercase tracking-wider text-slate-400">
              Selection
            </div>
            <div className="mt-0.5 text-[10px] text-white truncate leading-relaxed">
              {selectionBadgeLabel}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {viewMode === 'discover' && !showMobileDiscoverTabs ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isMobileViewport) {
                    onToggleMobileBrushMode?.();
                  } else {
                    onToggleLassoMode?.();
                  }
                }}
                className={`px-2 py-1.5 rounded border text-[10px] font-medium transition-colors ${
                  isBrushModeEnabled
                    ? 'bg-pink-600/20 border border-pink-500/30 text-pink-200 hover:bg-pink-600/30'
                    : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent text-slate-400'
                }`}
              >
                {isMobileViewport ? (isBrushModeEnabled ? 'Brush on' : 'Brush off') : (isBrushModeEnabled ? 'Lasso on' : 'Lasso off')}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCommunityMode?.();
                }}
                className={`px-2 py-1.5 rounded border text-[10px] font-medium transition-colors ${
                  isCommunityModeEnabled
                    ? 'bg-amber-600/20 border border-amber-500/30 text-amber-200 hover:bg-amber-600/30'
                    : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent text-slate-400'
                }`}
              >
                {isCommunityModeEnabled ? 'Community on' : 'Community off'}
              </button>
            </div>
          ) : null}
          {selectedAccounts.size > 0 && (
            <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-300 tabular-nums">
              {selectedAccounts.size}
            </span>
          )}
          {hasSelection && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClearSelection();
                onClearManualSelection?.();
              }}
              className="p-1 rounded hover:bg-slate-700 transition-colors"
              title="Clear selection"
            >
              <X className="w-4 h-4 text-slate-400" />
            </button>
          )}
          {isExpanded ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </div>
      </div>

      {isExpanded && (
        <>
          {showMobileDiscoverTabs ? (
            <div className="px-3 py-2 border-b border-slate-700/50 space-y-2">
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() => setDiscoverInteractionTab('search')}
                  className={`px-2 py-2 text-[10px] font-medium rounded transition-colors ${
                    mobileDiscoverTab === 'search'
                      ? 'bg-slate-800 text-white'
                      : 'bg-slate-800/40 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => setDiscoverInteractionTab('lasso')}
                  className={`px-2 py-2 text-[10px] font-medium rounded transition-colors ${
                    mobileDiscoverTab === 'lasso'
                      ? 'bg-pink-600/20 text-pink-100 border border-pink-500/30'
                      : 'bg-slate-800/40 text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  Brush
                </button>
                <button
                  type="button"
                  onClick={() => setDiscoverInteractionTab('community')}
                  className={`px-2 py-2 text-[10px] font-medium rounded transition-colors ${
                    mobileDiscoverTab === 'community'
                      ? 'bg-amber-600/20 text-amber-100 border border-amber-500/30'
                      : 'bg-slate-800/40 text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  Community
                </button>
              </div>

              {mobileDiscoverTab === 'search' ? (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search by username..."
                      className="w-full pl-8 pr-3 py-2 bg-slate-800 border border-slate-700 rounded-md text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/30"
                    />
                    {isSearching ? (
                      <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 animate-spin" />
                    ) : null}
                  </div>

                  {searchError ? <div className="text-[10px] text-red-400">{searchError}</div> : null}

                  <div className="rounded border border-slate-700/50 bg-slate-950/40">
                    {mobileSearchResults.length > 0 ? (
                      mobileSearchResults.map((result) => {
                        const community = (result.community ?? 0) % 10;
                        const color = communityColors[community] || '#888888';
                        const isSelected = selectedSearchResult?.twitter_id === result.twitter_id;

                        return (
                          <button
                            key={result.twitter_id}
                            onClick={() => handleSelectSearchResult(result)}
                            className={`flex w-full items-center gap-2 px-3 py-2 text-left border-b border-slate-800/60 last:border-b-0 ${
                              isSelected ? 'bg-amber-900/20' : 'hover:bg-slate-800/40'
                            }`}
                          >
                            <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[11px] text-white">{result.display_label}</div>
                              <div className="truncate text-[9px] text-slate-500">
                                {COMMUNITY_LABELS[result.community ?? 0] || `Community ${result.community ?? 'n/a'}`}
                              </div>
                            </div>
                            {isSelected ? <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" /> : null}
                          </button>
                        );
                      })
                    ) : (
                      <div className="px-3 py-3 text-[10px] text-slate-500">
                        {searchQuery.trim().length >= 2 ? 'No search results yet.' : 'Type at least 2 characters.'}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}

              {mobileDiscoverTab === 'lasso' ? (
                <div className="rounded border border-slate-700/50 bg-slate-950/40">
                  {isLoading ? (
                    <div className="px-3 py-3 text-[10px] text-slate-400 inline-flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading brush results...
                    </div>
                  ) : mobileLassoResults.length > 0 ? (
                    mobileLassoResults.map((node, index) => {
                      const community = (node.community ?? 0) % 10;
                      const color = communityColors[community] || '#888888';

                      return (
                        <div
                          key={`${node.twitter_id}-${index}`}
                          className="flex items-center gap-2 px-3 py-2 border-b border-slate-800/60 last:border-b-0"
                        >
                          <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11px] text-white">
                              {node.graph_label || node.label || `Node ${node.twitter_id.slice(0, 8)}...`}
                            </div>
                            <div className="truncate text-[9px] text-slate-500">
                              {COMMUNITY_LABELS[community] || `Community ${community}`}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="px-3 py-3 text-[10px] text-slate-500">
                      Activate brush mode, then drag your finger on the graph to collect matching accounts here.
                    </div>
                  )}
                </div>
              ) : null}

              {mobileDiscoverTab === 'community' ? (
                <div className="rounded border border-slate-700/50 bg-slate-950/40 px-3 py-3 text-[10px] text-slate-300">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-400">Mode</span>
                    <span className="text-amber-200">{isCommunityModeEnabled ? 'Active' : 'Inactive'}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <span className="text-slate-400">Selection</span>
                    <span className="truncate text-white">{contextCardTitle}</span>
                  </div>
                  <div className="mt-2 text-slate-500 leading-relaxed">
                    Tap a node to isolate its community. Tap empty space or clear selection to restore the full graph.
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="px-4 py-3 border-b border-slate-700/50">
            <div className="flex flex-wrap items-center gap-2">
              {viewMode === 'discover' && !hasSelection && !isBrushModeEnabled ? (
                <button
                  type="button"
                  onClick={() => onShowLassoHelp?.()}
                  className="px-3 py-2 rounded bg-slate-800/50 hover:bg-slate-800 border border-transparent text-[10px] text-slate-300 transition-colors"
                >
                  {isMobileViewport ? 'Show brush help' : 'Show lasso help'}
                </button>
              ) : null}

              {hasSelection ? (
                <button
                  type="button"
                  onClick={() => {
                    onClearSelection();
                    onClearManualSelection?.();
                  }}
                  className="px-3 py-2 rounded bg-slate-800/50 hover:bg-slate-800 border border-transparent text-[10px] text-slate-300 transition-colors"
                >
                  Clear selection
                </button>
              ) : null}

              {viewMode === 'discover' && selectionSummary?.sourceLabel === 'Community selection' ? (
                <button
                  type="button"
                  onClick={() => {
                    onClearSelection();
                    onClearManualSelection?.();
                  }}
                  className="px-3 py-2 rounded bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/30 text-[10px] text-amber-200 transition-colors"
                >
                  Show full graph
                </button>
              ) : null}
            </div>
          </div>

          {!showMobileDiscoverTabs ? (
          <>
          <div className="px-4 py-3 border-b border-slate-700/50">
            <div className="flex gap-1.5">
              {viewMode === 'discover' && (
                <button
                  onClick={() => { setActiveTab('search'); setCurrentPage(0); }}
                  className={`flex-1 px-2 py-2 text-[10px] rounded transition-colors ${
                    activeTab === 'search'
                      ? 'bg-amber-600/20 border border-amber-500/30 text-white'
                      : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent text-slate-400'
                  }`}
                >
                  <Search className="w-3 h-3 inline mr-1" />
                  Search
                </button>
              )}
              <button
                onClick={() => { setActiveTab('found'); setCurrentPage(0); onTabChange?.('found'); }}
                className={`flex-1 px-2 py-2 text-[10px] rounded transition-colors ${
                  activeTab === 'found'
                    ? 'bg-blue-600/20 border border-blue-500/30 text-white'
                    : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent text-slate-400'
                }`}
              >
                <Clock className="w-3 h-3 inline mr-1" />
                {foundTabLabel}
                <span className={`ml-1 tabular-nums ${activeTab === 'found' ? 'text-white' : 'text-slate-400'}`}>
                  {memberCount}
                </span>
              </button>
              <button
                onClick={() => { setActiveTab('connected'); setCurrentPage(0); onTabChange?.('connected'); }}
                className={`flex-1 px-2 py-2 text-[10px] rounded transition-colors ${
                  activeTab === 'connected'
                    ? 'bg-emerald-600/20 border border-emerald-500/30 text-white'
                    : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent text-slate-400'
                }`}
              >
                <CheckCircle className="w-3 h-3 inline mr-1" />
                {connectedTabLabel}
                <span className={`ml-1 tabular-nums ${activeTab === 'connected' ? 'text-white' : 'text-slate-400'}`}>
                  {connectedCount}
                </span>
              </button>
            </div>
          </div>

          {/* SEARCH TAB CONTENT */}
          {activeTab === 'search' && viewMode === 'discover' && (
            <div className="px-3 py-3">
              {/* Search input */}
              <div className="relative mb-3">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    const nextQuery = e.target.value;
                    setSearchQuery(nextQuery);
                    onSearchInputChange?.(nextQuery);
                  }}
                  placeholder="Search by username..."
                  className="w-full pl-8 pr-3 py-2 bg-slate-800 border border-slate-700 rounded-md text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/30"
                />
                {isSearching && (
                  <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 animate-spin" />
                )}
              </div>

              {/* Search error */}
              {searchError && (
                <div className="text-[10px] text-red-400 mb-2">{searchError}</div>
              )}

              {/* Search results */}
              {searchResults.length > 0 && (
                <div className="space-y-1 max-h-[35vh] overflow-y-auto">
                  {searchResults.map((result) => {
                    const community = (result.community ?? 0) % 10;
                    const color = communityColors[community] || '#888888';
                    const isSelected = selectedSearchResult?.twitter_id === result.twitter_id;
                    
                    return (
                      <button
                        key={result.twitter_id}
                        onClick={() => handleSelectSearchResult(result)}
                        className={`w-full text-left px-2.5 py-2 rounded-md transition-colors ${
                          isSelected 
                            ? 'bg-amber-900/30 border border-amber-500/50' 
                            : 'bg-slate-800/50 hover:bg-slate-800 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <div 
                            className="w-2.5 h-2.5 rounded-full flex-shrink-0" 
                            style={{ backgroundColor: color }}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="text-[11px] text-white font-medium truncate">
                              {result.display_label}
                            </div>
                            {/* Bluesky handle */}
                            {result.bluesky_handle && (
                              <div className="text-[10px] text-blue-400 truncate">
                                @{result.bluesky_handle}
                              </div>
                            )}
                            {/* Mastodon handle */}
                            {result.mastodon_handle && (
                              <div className="text-[10px] text-purple-400 truncate">
                                {result.mastodon_handle}
                              </div>
                            )}
                            {result.description && (
                              <div className="text-[9px] text-slate-400 truncate mt-0.5">
                                {result.description}
                              </div>
                            )}
                          </div>
                          {isSelected && (
                            <MapPin className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Empty state */}
              {searchQuery.length < 2 && searchResults.length === 0 && !searchError && (
                <div className="text-center py-4">
                  <Search className="w-6 h-6 text-slate-600 mx-auto mb-2" />
                  <p className="text-[10px] text-slate-500">
                    Type at least 2 characters to search
                  </p>
                </div>
              )}

              {/* Selected result info */}
              {selectedSearchResult && (
                <div className="mt-3 pt-3 border-t border-slate-700/50">
                  <div className="flex items-center gap-2 text-[10px] text-amber-400">
                    <MapPin className="w-3 h-3" />
                    <span>Highlighted on graph</span>
                  </div>
                  <div className="mt-1 text-[9px] text-slate-500">
                    Community: {COMMUNITY_LABELS[selectedSearchResult.community ?? 0] || `Community ${selectedSearchResult.community}`}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* FOUND TAB CONTENT */}
          {activeTab === 'found' && (
            <>
              {/* Empty state - no lasso selection - clickable to show lasso help */}
              {!hasSelection && (
            <button
              onClick={() => onShowLassoHelp?.()}
              className="w-full px-4 py-6 text-center hover:bg-slate-800/50 transition-colors cursor-pointer"
            >
              <Lasso className="w-8 h-8 text-slate-600 mx-auto mb-3 group-hover:text-amber-400" />
              <p className="text-[11px] text-slate-400 mb-1">
                Use the lasso tool to capture accounts
              </p>
              <p className="text-[9px] text-slate-500">
                Draw a selection around nodes on the graph to discover and follow accounts
              </p>
              <p className="text-[9px] text-amber-400/70 mt-2">
                Click here to see how
              </p>
            </button>
          )}

          {/* Action Buttons - only show when there's a selection */}
          {hasSelection && (
            <div className="px-4 py-3 border-b border-slate-700/50 flex gap-2">
            <button
              onClick={() => {
                if (!isLoggedIn) {
                  onShowLoginModal?.();
                  return;
                }
                handleFollow(false);
              }}
              disabled={selectedAccounts.size === 0 || isFollowing || isLoading}
              className="flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 disabled:opacity-50 disabled:cursor-not-allowed text-[10px] font-medium text-blue-200 transition-colors"
            >
              {isFollowing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Zap className="w-3 h-3" />
              )}
              Follow ({selectedAccounts.size})
            </button>
            <button
              onClick={() => {
                if (!isLoggedIn) {
                  onShowLoginModal?.();
                  return;
                }
                handleFollow(true);
              }}
              disabled={memberCount === 0 || isFollowing || isLoading}
              className="flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/30 disabled:opacity-50 disabled:cursor-not-allowed text-[10px] font-medium text-purple-200 transition-colors"
            >
              {isFollowing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Users className="w-3 h-3" />
              )}
              All ({memberCount})
            </button>
            </div>
          )}

          {/* Select All / Deselect All - only show when there's a selection */}
          {hasSelection && memberCount > 0 && (
            <div className="px-4 py-2 border-b border-slate-700/50 flex justify-between items-center">
              <button
                onClick={selectAll}
                className="text-[10px] text-slate-400 hover:text-white transition-colors"
              >
                Select all
              </button>
              <button
                onClick={deselectAll}
                className="text-[10px] text-slate-400 hover:text-white transition-colors"
              >
                Deselect all
              </button>
            </div>
          )}

          {/* Loading indicator - only show when there's a selection */}
          {hasSelection && isLoading && (
            <div className="px-3 py-4 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 text-slate-400 animate-spin" />
              <span className="text-[10px] text-slate-400">Loading accounts...</span>
            </div>
          )}

          {/* Error message */}
          {hasSelection && error && (
            <div className="px-3 py-2 bg-red-900/20 border-b border-red-500/30">
              <span className="text-[10px] text-red-400">{error}</span>
            </div>
          )}

          {/* Members List - only show when there's a selection */}
          {hasSelection && (
          <div className="max-h-[40vh] overflow-y-auto">
            {!isLoading && paginatedNodes.length === 0 && (
              <div className="px-3 py-4 text-center">
                <span className="text-[10px] text-slate-500">
                  No accounts found from the current selection
                </span>
              </div>
            )}
            {paginatedNodes.map((node, index) => {
              const community = (node.community ?? 0) % 10;
              const color = communityColors[community] || '#888888';
              const isSelected = selectedAccounts.has(node.twitter_id);
              const isManualSelected = manualSelectedHash === node.hash;
              
              return (
                <div
                  key={`${node.twitter_id}-${index}`}
                  onClick={() => toggleAccount(node.twitter_id)}
                  className={`px-3 py-2 border-b border-slate-800/50 cursor-pointer transition-colors ${
                    isManualSelected
                      ? 'bg-amber-900/30 ring-1 ring-amber-500/40'
                      : isSelected
                        ? 'bg-emerald-900/20'
                        : 'hover:bg-slate-800/30'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    {/* Checkbox */}
                    <div className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors ${
                      isSelected 
                        ? 'bg-emerald-500 border-emerald-500' 
                        : 'border-slate-600 hover:border-slate-500'
                    }`}>
                      {isSelected && <Check className="w-3 h-3 text-white" />}
                    </div>

                    {/* Community color dot */}
                    <div 
                      className="w-2 h-2 rounded-full flex-shrink-0" 
                      style={{ backgroundColor: color }}
                    />
                    
                    {/* Account handles and community */}
                    <div className="flex-1 min-w-0">
                      {node.bluesky_handle && (
                        <a
                          href={`https://bsky.app/profile/${node.bluesky_handle}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 text-[12px] text-blue-400 hover:text-blue-300 transition-colors font-medium"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="truncate">@{node.bluesky_handle}</span>
                          <ExternalLink className="w-3 h-3 flex-shrink-0" />
                        </a>
                      )}
                      {node.mastodon_handle && (
                        (() => {
                          const mastodonUrl = getMastodonProfileUrl(node.mastodon_handle);
                          return mastodonUrl ? (
                            <a
                              href={mastodonUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-[12px] text-purple-400 hover:text-purple-300 transition-colors font-medium"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="truncate">{node.mastodon_handle}</span>
                              <ExternalLink className="w-3 h-3 flex-shrink-0" />
                            </a>
                          ) : (
                            <span className="text-[12px] text-purple-400 truncate block font-medium">
                              {node.mastodon_handle}
                            </span>
                          );
                        })()
                      )}
                      {/* Community label */}
                      <span className="text-[10px] text-slate-500 truncate block mt-0.5">
                        {COMMUNITY_LABELS[community] || `Community ${community}`}
                      </span>
                    </div>
                    {isManualSelected && (
                      <span className="text-[9px] uppercase tracking-wide text-amber-300 border border-amber-400/40 rounded px-1.5 py-0.5">
                        Clicked
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          )}

          {/* Pagination - only show when there's a selection */}
          {hasSelection && totalPages > 1 && (
            <div className="px-3 py-2 border-t border-slate-700/50 flex items-center justify-between">
              <button
                onClick={() => setCurrentPage(p => Math.max(0, p - 1))}
                disabled={currentPage === 0}
                className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronLeft className="w-4 h-4 text-slate-400" />
              </button>
              <span className="text-[10px] text-slate-500 tabular-nums">
                {currentPage + 1} / {totalPages}
              </span>
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages - 1, p + 1))}
                disabled={currentPage >= totalPages - 1}
                className="p-1 rounded hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              >
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </button>
            </div>
          )}

          {/* Footer for Pending tab */}
          {activeTab === 'found' && (
            <div className="px-3 py-2 border-t border-slate-700/50 bg-slate-900/50">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Users className="w-3 h-3 text-slate-500" />
                  <span className="text-[9px] text-slate-500">
                    {capturedCount} captured · {memberCount} found
                  </span>
                </div>
                {!isLoggedIn && (
                  <span className="text-[9px] text-amber-400">
                    Login to follow
                  </span>
                )}
              </div>
            </div>
          )}
            </>
          )}

          {/* CONNECTED TAB CONTENT */}
          {activeTab === 'connected' && (
            <>
              {/* Loading state */}
              {lassoLoading && (
                <div className="px-3 py-4 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 text-slate-400 animate-spin" />
                  <span className="text-[10px] text-slate-400">Loading connections...</span>
                </div>
              )}

              {/* Empty state */}
              {!lassoLoading && lassoCompleted.length === 0 && (
                <div className="px-4 py-6 text-center">
                  <CheckCircle className="w-8 h-8 text-slate-600 mx-auto mb-3" />
                  <p className="text-[11px] text-slate-400 mb-1">
                    No connections yet
                  </p>
                  <p className="text-[9px] text-slate-500">
                    Use the lasso tool to select and follow accounts
                  </p>
                </div>
              )}

              {/* Connected accounts list */}
              {!lassoLoading && lassoCompleted.length > 0 && (
                <div className="max-h-[40vh] overflow-y-auto">
                  {lassoCompleted.map((connection, index) => (
                    <div
                      key={`${connection.id}-${index}`}
                      className="px-3 py-2 border-b border-slate-800/50 hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        {/* Account handles */}
                        <div className="flex-1 min-w-0">
                          {connection.bluesky_handle && (
                            <a
                              href={`https://bsky.app/profile/${connection.bluesky_handle}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1 text-[12px] text-blue-400 hover:text-blue-300 transition-colors font-medium"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="truncate">@{connection.bluesky_handle}</span>
                              <ExternalLink className="w-3 h-3 flex-shrink-0" />
                            </a>
                          )}
                          {connection.mastodon_handle && (
                            (() => {
                              const mastodonUrl = getMastodonProfileUrl(connection.mastodon_handle);
                              return mastodonUrl ? (
                                <a
                                  href={mastodonUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center gap-1 text-[12px] text-purple-400 hover:text-purple-300 transition-colors font-medium"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span className="truncate">{connection.mastodon_handle}</span>
                                  <ExternalLink className="w-3 h-3 flex-shrink-0" />
                                </a>
                              ) : (
                                <span className="text-[12px] text-purple-400 truncate block font-medium">
                                  {connection.mastodon_handle}
                                </span>
                              );
                            })()
                          )}
                          {!connection.bluesky_handle && !connection.mastodon_handle && (
                            <span className="text-[12px] text-slate-500 font-medium">
                              ID: {connection.target_twitter_id}
                            </span>
                          )}
                        </div>
                        
                        {/* Platform badge */}
                        <span className={`text-[8px] px-1 py-0.5 rounded flex-shrink-0 ${
                          connection.platform === 'bluesky' ? 'bg-blue-900/50 text-blue-400' :
                          'bg-purple-900/50 text-purple-400'
                        }`}>
                          {connection.platform}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Footer for Connected tab */}
              <div className="px-3 py-2 border-t border-slate-700/50 bg-slate-900/50">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <CheckCircle className="w-3 h-3 text-emerald-500" />
                    <span className="text-[9px] text-slate-500">
                      {connectedCount} connected
                    </span>
                  </div>
                  {lassoStats && lassoStats.failed > 0 && (
                    <span className="text-[9px] text-red-400">
                      {lassoStats.failed} failed
                    </span>
                  )}
                </div>
              </div>
            </>
          )}
          </>
          ) : null}
        </>
      )}
    </div>
  );
}
