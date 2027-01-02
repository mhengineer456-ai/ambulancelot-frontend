import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  approveLotGroup,
  clearChatMessages,
  createConversation,
  deleteConversation,
  deleteSingleMessage,
  fetchConversationMessages,
  fetchConversations,
  fetchCurrentUser,
  fetchDailySummary,
  fetchHealth,
  fetchMyTimelineGroups,
  fetchPendingCalls,
  fetchPendingTrackers,
  getStoredToken,
  initiateDirectCall,
  sendChatMessage,
  setStoredToken,
  toggleMessageReaction,
  togglePinMessage,
  updateLotStageStatus,
  type AuthUser,
  type ChatMessage,
  type Conversation,
  type DailySummaryResponse,
  type DirectoryUser,
  type PendingChallanItem,
  type SeenByUser,
  type TimelineGroup,
  type UnreturnedRgpItem,
} from './api/client';
import { AuthPortal } from './components/AuthPortal';
import {
  CallModal,
  type ActiveCallState,
  type IncomingCallSignal,
} from './components/CallModal';
import { CallHistoryPanel } from './components/CallHistoryPanel';
import {
  DirectCallModal,
  type ActiveDirectCall,
} from './components/DirectCallModal';
import {
  IconAlert,
  IconArrowLeft,
  IconBell,
  IconChevronRight,
  IconEdit,
  IconLayers,
  IconMessage,
  IconPhone,
  IconSearch,
  IconSettings,
  IconTrash,
  IconVideo,
} from './components/Icons';
import { MessageComposer } from './components/MessageComposer';
import { MessageList } from './components/MessageList';
import {
  isSoundEnabled,
  playGroupNotificationSound,
  registerNotificationServiceWorker,
  requestNotificationPermission,
  setSoundEnabled,
  showBrowserNotification,
  unlockAudio,
} from './utils/sound';
import { initWebFcmAndRegister } from './utils/fcm';

type Tab = 'chats' | 'bays' | 'calls' | 'alerts' | 'settings';

interface LiveNotification {
  id: string;
  title: string;
  body: string;
  conversationId: number;
  lotNumber: string;
  category: 'po' | 'cutting' | 'stitching' | 'message' | 'call' | 'group';
  timestamp: string;
  read: boolean;
}

function formatShortTime(isoString: string): string {
  const normalized = isoString.includes('T') ? isoString : `${isoString.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function cleanPreviewText(text: string): string {
  if (text.startsWith('[CRITICAL]')) {
    return `CRITICAL: ${text.replace(/^\[CRITICAL\]\s*/, '').trim()}`;
  }
  if (text.startsWith('[AUDIO:')) {
    const nl = text.indexOf('\n');
    if (nl !== -1) {
      return `Voice Message: ${text.slice(nl + 1).trim()}`;
    }
    return 'Voice Message';
  }
  if (text.startsWith('[PHOTO:')) return 'Photo';
  if (text.startsWith('[VIDEO:')) return 'Video';
  if (text.startsWith('[DOC:')) return 'Document';
  if (text.startsWith('[CALL_LOG:')) return 'Call Log';
  if (text.includes('[ZIP_DORI_ISSUE:')) {
    const match = text.match(/\[ZIP_DORI_ISSUE:(\{[\s\S]*\})\]/);
    if (match) {
      try {
        const d = JSON.parse(match[1]) as {
          poType?: string;
          receiverName?: string;
          piecesIssued?: number;
          slipNo?: string;
        };
        return `${d.poType || 'ZIP'} issued to ${d.receiverName || 'Receiver'} (${d.piecesIssued || 0} PCS) • ${d.slipNo || ''}`.trim();
      } catch {
        // Fallback below
      }
    }
    return 'Zip / Dori Issued';
  }
  if (text.includes('[CHALLAN_INFO:')) {
    const match = text.match(/\[CHALLAN_INFO:(\{[\s\S]*\})\]/);
    if (match) {
      try {
        const d = JSON.parse(match[1]) as {
          number?: string;
          stageLabel?: string;
          totalQty?: number;
        };
        return `${d.stageLabel || 'Challan Issued'} • ${d.number || ''} (${d.totalQty || 0} PCS)`.trim();
      } catch {
        // Fallback below
      }
    }
    return 'Challan Issued';
  }
  if (text.includes('[RGP_INFO:')) {
    const match = text.match(/\[RGP_INFO:(\{[\s\S]*\})\]/);
    if (match) {
      try {
        const d = JSON.parse(match[1]) as {
          rgpNo?: string;
          rgpType?: string;
          vendor?: string;
          status?: string;
        };
        return `${d.rgpNo || 'RGP'} (${d.rgpType || 'Material'}) • ${d.status || 'Dispatched'}${d.vendor ? ` to ${d.vendor}` : ''}`.trim();
      } catch {
        // Fallback below
      }
    }
    return 'RGP Gate Pass';
  }
  return text.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [lotGroups, setLotGroups] = useState<TimelineGroup[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [inChatView, setInChatView] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>('chats');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [seenBy, setSeenBy] = useState<SeenByUser[]>([]);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [homeSearchQuery, setHomeSearchQuery] = useState('');
  const [homeFilter, setHomeFilter] = useState<'all' | 'delayed' | 'unread'>('all');
  const [brandFilter, setBrandFilter] = useState<string>('ALL');
  const [showDispatched, setShowDispatched] = useState<boolean>(false);
  const [typingByConvId, setTypingByConvId] = useState<Record<number, string[]>>({});
  const [dailySummary, setDailySummary] = useState<DailySummaryResponse | null>(null);
  const [pendingTrackers, setPendingTrackers] = useState<{
    pendingChallans: PendingChallanItem[];
    unreturnedRgps: UnreturnedRgpItem[];
  } | null>(null);
  const [stageUpdating, setStageUpdating] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isLoadingGroups, setIsLoadingGroups] = useState(true);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [approvingLotNo, setApprovingLotNo] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newGroupToast, setNewGroupToast] = useState<TimelineGroup | null>(null);
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [unreadByConvId, setUnreadByConvId] = useState<Record<number, number>>({});
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [activeDirectCall, setActiveDirectCall] = useState<ActiveDirectCall | null>(null);
  const [callSocket, setCallSocket] = useState<Socket | null>(null);
  const [latestCallSignal, setLatestCallSignal] = useState<IncomingCallSignal | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<ChatMessage | null>(null);
  const [showTimelineBar, setShowTimelineBar] = useState(false);
  const [showChatSearch, setShowChatSearch] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [jumpToMessageId, setJumpToMessageId] = useState<number | null>(null);
  const [notifStatus, setNotifStatus] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [notifPromptDismissed, setNotifPromptDismissed] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [isClearingChat, setIsClearingChat] = useState(false);
  const [fcmStatusText, setFcmStatusText] = useState<string>('');
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => isSoundEnabled());
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('ambulance_lot_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('ambulance_lot_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live' | 'reconnecting'>('connecting');
  const [notifications, setNotifications] = useState<LiveNotification[]>([]);
  const seenNotifKeysRef = useRef<Set<string>>(new Set());
  const knownLotsRef = useRef<Set<string>>(new Set());
  const initialSyncDoneRef = useRef(false);
  const activeIdRef = useRef<number | null>(null);
  const messagesCacheRef = useRef<
    Map<number, { messages: ChatMessage[]; seenBy: SeenByUser[]; hasMore: boolean }>
  >(new Map());

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  const totalUnreadMessages = Object.values(unreadByConvId).reduce((sum, n) => sum + n, 0);
  const unreadNotifCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const badgeCount = totalUnreadMessages + unreadNotifCount;
    document.title = badgeCount > 0 ? `(${badgeCount}) Ambulance Lot` : 'Ambulance Lot';
  }, [totalUnreadMessages, unreadNotifCount]);

  const pushLiveNotification = useCallback(
    (item: Omit<LiveNotification, 'timestamp' | 'read'>) => {
      if (seenNotifKeysRef.current.has(item.id)) return;
      seenNotifKeysRef.current.add(item.id);
      if (seenNotifKeysRef.current.size > 300) {
        const firstKey = seenNotifKeysRef.current.values().next().value;
        if (firstKey) seenNotifKeysRef.current.delete(firstKey);
      }

      const entry: LiveNotification = {
        ...item,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        read: activeIdRef.current === item.conversationId && document.visibilityState === 'visible',
      };
      setNotifications((prev) => [entry, ...prev].slice(0, 50));

      playGroupNotificationSound();
      showBrowserNotification(item.title, item.body, {
        tag: item.id,
        conversationId: item.conversationId,
        onClick: () => {
          setActiveId(item.conversationId);
          setInChatView(true);
          setUnreadByConvId((prev) => ({ ...prev, [item.conversationId]: 0 }));
          setNotifications((prev) =>
            prev.map((n) => (n.conversationId === item.conversationId ? { ...n, read: true } : n))
          );
        },
      });
    },
    []
  );

  const notifyLotChange = useCallback(
    (target: TimelineGroup, reason: string) => {
      const category: LiveNotification['category'] = reason.toLowerCase().includes('cutting')
        ? 'cutting'
        : reason.toLowerCase().includes('po')
          ? 'po'
          : reason.toLowerCase().includes('stitching')
            ? 'stitching'
            : 'group';
      pushLiveNotification({
        id: `lot-${target.conversationId}-${reason}-${Math.floor(Date.now() / 5000)}`,
        title: target.groupTitle,
        body: reason,
        conversationId: target.conversationId,
        lotNumber: target.lotNumber,
        category,
      });
      setNewGroupToast({ ...target, groupTitle: `${reason}: ${target.groupTitle}` });
      setTimeout(() => {
        setNewGroupToast((curr) => (curr?.lotNumber === target.lotNumber ? null : curr));
      }, 6000);
    },
    [pushLiveNotification]
  );

  const syncGroupsAndNotify = useCallback(async () => {
    try {
      const res = await fetchMyTimelineGroups();
      const incoming = res.groups;
      setLotGroups(incoming);
      setUnreadByConvId((prev) => {
        const next = { ...prev };
        for (const g of incoming) {
          if (typeof g.unreadCount === 'number') {
            next[g.conversationId] =
              activeIdRef.current === g.conversationId ? 0 : g.unreadCount;
          }
        }
        return next;
      });
      if (user?.id) {
        try {
          localStorage.setItem(`ambulance_lot_groups_${user.id}`, JSON.stringify(incoming));
        } catch {
          // Ignore quota errors
        }
      }

      const newlyCreated = incoming.filter(
        (g) => g.isNew || (initialSyncDoneRef.current && !knownLotsRef.current.has(g.lotNumber))
      );
      const newCuttingGroups = incoming.filter((g) => g.hasNewCutting);
      const updatedGroups = incoming.filter((g) => g.hasUpdate);

      for (const g of incoming) {
        knownLotsRef.current.add(g.lotNumber);
      }
      initialSyncDoneRef.current = true;

      if (newlyCreated.length > 0 || newCuttingGroups.length > 0 || updatedGroups.length > 0) {
        const target = newCuttingGroups[0] || updatedGroups[0] || newlyCreated[0];
        const reason = newCuttingGroups.length > 0
          ? 'Cutting Completed'
          : updatedGroups.length > 0
            ? 'Lot Updated'
            : 'New Group Created';

        notifyLotChange(target, reason);

        fetchConversations()
          .then((c) => setConversations(c.conversations))
          .catch(() => {});

        const currentActive = activeIdRef.current;
        if (
          currentActive &&
          (newCuttingGroups.some((g) => g.conversationId === currentActive) ||
            updatedGroups.some((g) => g.conversationId === currentActive))
        ) {
          fetchConversationMessages(currentActive)
            .then((d) => setMessages(d.messages))
            .catch(() => {});
        }
      }
    } catch {
      // Ignore transient polling errors
    }
  }, [notifyLotChange]);

  const loadData = useCallback(async () => {
    setIsLoadingGroups(true);
    try {
      const [convRes] = await Promise.all([
        fetchConversations(),
        syncGroupsAndNotify(),
        fetchHealth()
          .then(() => setBackendOnline(true))
          .catch(() => setBackendOnline(false)),
      ]);
      setConversations(convRes.conversations);
    } catch (err) {
      setBackendOnline(false);
      setError(err instanceof Error ? err.message : 'Failed to load data');
    } finally {
      setIsLoadingGroups(false);
    }
  }, [syncGroupsAndNotify]);

  // Unlock Web Audio on first user interaction and register PWA Service Worker for mobile notifications.
  useEffect(() => {
    registerNotificationServiceWorker();
    const params = new URLSearchParams(window.location.search);
    const convParam = Number(params.get('conv'));
    if (Number.isInteger(convParam) && convParam > 0) {
      setActiveId(convParam);
      setInChatView(true);
    }

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_CONVERSATION' && event.data?.conversationId) {
        const cid = Number(event.data.conversationId);
        setActiveId(cid);
        setInChatView(true);
        setUnreadByConvId((prev) => ({ ...prev, [cid]: 0 }));
      }
    };
    navigator.serviceWorker?.addEventListener('message', handleSwMessage);

    const handleUnlock = () => unlockAudio();
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      navigator.serviceWorker?.removeEventListener('message', handleSwMessage);
    };
  }, []);

  // Mobile / Android hardware Back button navigation: return to Chats screen before exiting app
  const navStateRef = useRef({
    inChatView: false,
    activeTab: 'chats' as string,
    showGroupInfo: false,
    hasPreviewPhoto: false,
    showClearConfirm: false,
  });

  useEffect(() => {
    const hasSubView =
      inChatView ||
      activeTab !== 'chats' ||
      showGroupInfo ||
      Boolean(previewPhotoUrl) ||
      showClearConfirm;
    navStateRef.current = {
      inChatView,
      activeTab,
      showGroupInfo,
      hasPreviewPhoto: Boolean(previewPhotoUrl),
      showClearConfirm,
    };
    if (hasSubView && !window.history.state?.ambulanceNav) {
      window.history.pushState({ ambulanceNav: true }, '');
    }
  }, [inChatView, activeTab, showGroupInfo, previewPhotoUrl, showClearConfirm]);

  useEffect(() => {
    const handlePopState = () => {
      const s = navStateRef.current;
      if (s.hasPreviewPhoto) {
        setPreviewPhotoUrl(null);
        window.history.pushState({ ambulanceNav: true }, '');
        return;
      }
      if (s.showClearConfirm) {
        setShowClearConfirm(false);
        window.history.pushState({ ambulanceNav: true }, '');
        return;
      }
      if (s.showGroupInfo) {
        setShowGroupInfo(false);
        window.history.pushState({ ambulanceNav: true }, '');
        return;
      }
      if (s.inChatView) {
        setInChatView(false);
        if (s.activeTab !== 'chats') {
          window.history.pushState({ ambulanceNav: true }, '');
        }
        return;
      }
      if (s.activeTab !== 'chats') {
        setActiveTab('chats');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    fetchCurrentUser()
      .then((res) => setUser(res.user))
      .catch((err: Error & { status?: number }) => {
        if (err?.status === 401) {
          setStoredToken(null);
        }
      })
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!user) return;
    try {
      const cached = localStorage.getItem(`ambulance_lot_groups_${user.id}`);
      if (cached) {
        const parsed = JSON.parse(cached) as TimelineGroup[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setLotGroups((prev) => (prev.length > 0 ? prev : parsed));
          for (const g of parsed) knownLotsRef.current.add(g.lotNumber);
        }
      }
    } catch {
      // Ignore corrupt cache
    }
    void loadData();

    const token = getStoredToken();
    const apiBase = import.meta.env.VITE_API_BASE_URL || '/api';
    let es: EventSource | null = null;
    let hasOpenedOnce = false;

    if (token && typeof EventSource !== 'undefined') {
      setStreamStatus('connecting');
      es = new EventSource(`${apiBase}/timeline/stream?token=${encodeURIComponent(token)}`);

      es.onopen = () => {
        setStreamStatus('live');
        setBackendOnline(true);
        if (hasOpenedOnce) {
          // Catch up any messages or PO updates missed during reconnect
          void fetchConversations().then((c) => setConversations(c.conversations)).catch(() => {});
          if (activeIdRef.current) {
            void fetchConversationMessages(activeIdRef.current)
              .then((d) => setMessages(d.messages))
              .catch(() => {});
          }
        }
        hasOpenedOnce = true;
      };

      es.onerror = () => {
        setStreamStatus('reconnecting');
      };

      es.addEventListener('new-message', (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            conversationId: number;
            lotNumber: string;
            groupTitle: string;
            message: ChatMessage;
          };
          const { conversationId, lotNumber, groupTitle, message } = parsed;
          if (!message) return;

          if (activeIdRef.current === conversationId) {
            setMessages((prev) =>
              prev.some((m) => m.id === message.id) ? prev : [...prev, message]
            );
          } else {
            setUnreadByConvId((prev) => ({
              ...prev,
              [conversationId]: (prev[conversationId] || 0) + 1,
            }));
          }

          const sender = message.sender_name || 'Group Member';
          const preview = cleanPreviewText(message.content).slice(0, 80);
          const category: LiveNotification['category'] = message.content.includes('[PURCHASE_ORDER:')
            ? 'po'
            : message.content.includes('[CUTTING_MATRIX:')
              ? 'cutting'
              : message.content.includes('[STITCHING_STATUS:')
                ? 'stitching'
                : 'message';

          const lowerContent = message.content.toLowerCase();
          const isTaggedMe =
            (user.fullName && lowerContent.includes(`@${user.fullName.toLowerCase()}`)) ||
            (user.username && lowerContent.includes(`@${user.username.toLowerCase()}`));

          pushLiveNotification({
            id: `msg-${message.id}`,
            title: isTaggedMe ? `${sender} tagged you • ${groupTitle}` : `${sender} • ${groupTitle}`,
            body: preview,
            conversationId,
            lotNumber,
            category,
          });

          setNewGroupToast({
            lotNumber,
            groupTitle: isTaggedMe
              ? `You were tagged by ${sender} in ${groupTitle}: ${preview}`
              : `${sender} in ${groupTitle}: ${preview}`,
            conversationId,
            jobOrderNo: '',
            partyName: '',
            brand: '',
            garmentType: '',
            lotType: '',
            approvalStatus: '',
            primaryFollowUp: '',
            supportFollowUp: '',
            myTasks: [],
            totalTasks: 0,
            pendingCount: 0,
          });
          setTimeout(() => {
            setNewGroupToast((curr) => (curr?.conversationId === conversationId ? null : curr));
          }, 5000);
        } catch {
          // Ignore malformed new-message payload
        }
      });

      es.addEventListener('message-updated', (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            conversationId: number;
            message: ChatMessage;
          };
          if (!parsed.message) return;
          if (activeIdRef.current === parsed.conversationId) {
            setMessages((prev) =>
              prev.map((m) => (m.id === parsed.message.id ? parsed.message : m))
            );
          }
        } catch {
          // Ignore malformed message-updated payload
        }
      });

      es.addEventListener('message-deleted', (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            conversationId: number;
            messageId: number;
          };
          if (activeIdRef.current === parsed.conversationId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === parsed.messageId
                  ? { ...m, deleted_for_everyone: 1, content: 'This message was deleted' }
                  : m
              )
            );
          }
        } catch {
          // Ignore malformed event
        }
      });

      es.addEventListener('call-signal', (event) => {
        try {
          const signal = JSON.parse((event as MessageEvent).data) as IncomingCallSignal;
          setLatestCallSignal(signal);
          if (signal.type === 'call-invite') {
            playGroupNotificationSound();
            showBrowserNotification(
              `Incoming ${signal.callType === 'video' ? 'Video' : 'Voice'} Call`,
              `${signal.fromName} • ${signal.groupTitle || 'Lot Group'}`
            );
            setActiveCall((curr) =>
              curr
                ? curr
                : {
                    mode: 'incoming',
                    callType: signal.callType,
                    conversationId: signal.conversationId,
                    groupTitle: signal.groupTitle || 'Lot Group',
                    peerUserId: signal.fromUserId,
                    peerName: signal.fromName,
                  }
            );
          }
        } catch {
          // Ignore malformed call signal
        }
      });

      es.addEventListener('lot-update', (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            updatedLots?: Array<{
              lotNumber: string;
              groupTitle: string;
              conversationId: number;
              isNew?: boolean;
              hasUpdate?: boolean;
              hasNewCutting?: boolean;
              hasNewMessage?: boolean;
              reason?: string;
              eventType?: string;
            }>;
          };
          const first = parsed.updatedLots?.[0];
          if (first) {
            const reason =
              first.reason ||
              (first.hasNewMessage
                ? 'New Message'
                : first.hasNewCutting
                  ? 'Cutting Completed'
                  : first.hasUpdate
                    ? 'Lot Updated'
                    : 'New Group Created');
            const category: LiveNotification['category'] =
              first.eventType === 'po-updated'
                ? 'po'
                : first.eventType === 'stitching-updated'
                  ? 'stitching'
                  : first.hasNewCutting
                    ? 'cutting'
                    : first.hasNewMessage
                      ? 'message'
                      : 'group';
            pushLiveNotification({
              id: `sse-${first.conversationId}-${reason}-${Math.floor(Date.now() / 4000)}`,
              title: first.groupTitle,
              body: reason,
              conversationId: first.conversationId,
              lotNumber: first.lotNumber,
              category,
            });
            setNewGroupToast({
              lotNumber: first.lotNumber,
              groupTitle: `${reason}: ${first.groupTitle}`,
              conversationId: first.conversationId,
              jobOrderNo: '',
              partyName: '',
              brand: '',
              garmentType: '',
              lotType: '',
              approvalStatus: '',
              primaryFollowUp: '',
              supportFollowUp: '',
              myTasks: [],
              totalTasks: 0,
              pendingCount: 0,
            });
            setTimeout(() => {
              setNewGroupToast((curr) => (curr?.lotNumber === first.lotNumber ? null : curr));
            }, 6000);
          }
        } catch {
          // Ignore malformed SSE payload
        }

        // Refresh groups, conversations, and active chat messages immediately.
        void fetchMyTimelineGroups()
          .then((r) => {
            setLotGroups(r.groups);
            setUnreadByConvId((prev) => {
              const next = { ...prev };
              for (const g of r.groups) {
                if (typeof g.unreadCount === 'number') {
                  next[g.conversationId] =
                    activeIdRef.current === g.conversationId ? 0 : g.unreadCount;
                }
              }
              return next;
            });
          })
          .catch(() => {});
        void fetchConversations().then((c) => setConversations(c.conversations)).catch(() => {});
        if (activeIdRef.current) {
          void fetchConversationMessages(activeIdRef.current)
            .then((d) => setMessages(d.messages))
            .catch(() => {});
        }
      });
    }

    return () => {
      es?.close();
    };
  }, [user, loadData]);

  // Socket.IO connection for 1-to-1 Voice & Video Calling
  useEffect(() => {
    if (!user) {
      setCallSocket(null);
      return;
    }
    const token = getStoredToken();
    if (!token) return;

    const apiBase = String(import.meta.env.VITE_API_BASE_URL || '/api').trim();
    const socketOrigin = /^https?:\/\//i.test(apiBase)
      ? apiBase.replace(/\/api\/?$/, '')
      : undefined;

    const sock = io(socketOrigin, {
      path: '/socket.io',
      auth: { token },
      transports: ['websocket', 'polling'],
    });
    setCallSocket(sock);

    sock.on(
      'chat:typing',
      (data: { conversationId: number; userId: number; fullName: string; isTyping: boolean }) => {
        if (Number(data.userId) === Number(user.id)) return;
        setTypingByConvId((prev) => {
          const curr = prev[data.conversationId] || [];
          if (data.isTyping) {
            if (curr.includes(data.fullName)) return prev;
            return { ...prev, [data.conversationId]: [...curr, data.fullName] };
          }
          const filtered = curr.filter((n) => n !== data.fullName);
          return { ...prev, [data.conversationId]: filtered };
        });
      }
    );

    sock.on(
      'chat:reaction',
      (data: {
        conversationId: number;
        messageId: number;
        reactions: Array<{ emoji: string; count: number; users: string[] }>;
      }) => {
        if (activeIdRef.current !== data.conversationId) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === data.messageId
              ? {
                  ...m,
                  reactions: data.reactions.map((r) => ({
                    ...r,
                    reactedByMe: r.users.includes(user.fullName),
                  })),
                }
              : m
          )
        );
      }
    );

    sock.on(
      'chat:read',
      (data: {
        conversationId: number;
        userId: number;
        fullName: string;
        lastReadMessageId: number;
        seenAt?: string;
      }) => {
        if (Number(data.userId) === Number(user.id)) return;
        if (activeIdRef.current !== data.conversationId) return;
        setSeenBy((prev) => {
          const idx = prev.findIndex((s) => Number(s.userId) === Number(data.userId));
          if (idx === -1) {
            return [
              {
                userId: data.userId,
                fullName: data.fullName,
                lastReadMessageId: data.lastReadMessageId,
                seenAt: data.seenAt,
              },
              ...prev,
            ];
          }
          return prev.map((s) =>
            Number(s.userId) === Number(data.userId)
              ? {
                  ...s,
                  fullName: data.fullName || s.fullName,
                  lastReadMessageId: Math.max(s.lastReadMessageId, data.lastReadMessageId),
                  seenAt: data.seenAt || s.seenAt,
                }
              : s
          );
        });
      }
    );

    sock.on(
      'call:incoming',
      (payload: {
        callId: string;
        callerId: number;
        callerName: string;
        callerDepartment?: string;
        callType: 'audio' | 'video';
        roomName: string;
        livekitEnabled: boolean;
      }) => {
        playGroupNotificationSound();
        showBrowserNotification(
          `Incoming ${payload.callType === 'video' ? 'Video' : 'Voice'} Call`,
          `${payload.callerName} is calling...`,
          { tag: `call-${payload.callId}` }
        );
        setActiveDirectCall((curr) =>
          curr
            ? curr
            : {
                callId: payload.callId,
                mode: 'incoming',
                callType: payload.callType,
                peerId: payload.callerId,
                peerName: payload.callerName,
                peerDepartment: payload.callerDepartment,
                roomName: payload.roomName,
                livekitEnabled: payload.livekitEnabled,
              }
        );
      }
    );

    sock.on(
      'chat:read',
      (data: {
        conversationId: number;
        userId: number;
        fullName: string;
        lastReadMessageId: number;
        seenAt?: string;
      }) => {
        if (Number(data.userId) === Number(user.id)) return;
        if (activeIdRef.current !== data.conversationId) return;
        setSeenBy((prev) => {
          const idx = prev.findIndex((s) => Number(s.userId) === Number(data.userId));
          if (idx === -1) {
            return [
              {
                userId: data.userId,
                fullName: data.fullName,
                lastReadMessageId: data.lastReadMessageId,
                seenAt: data.seenAt,
              },
              ...prev,
            ];
          }
          return prev.map((s) =>
            Number(s.userId) === Number(data.userId)
              ? {
                  ...s,
                  fullName: data.fullName || s.fullName,
                  lastReadMessageId: Math.max(s.lastReadMessageId, data.lastReadMessageId),
                  seenAt: data.seenAt || s.seenAt,
                }
              : s
          );
        });
      }
    );

    sock.on(
      'call:missed',
      (payload: { callId: string; callerName?: string; callType?: 'audio' | 'video' }) => {
        if (payload.callerName) {
          pushLiveNotification({
            id: `missed-${payload.callId}`,
            title: `Missed ${payload.callType === 'video' ? 'Video' : 'Voice'} Call`,
            body: `From ${payload.callerName}`,
            conversationId: 0,
            lotNumber: '',
            category: 'call',
          });
        }
      }
    );

    return () => {
      sock.disconnect();
      setCallSocket(null);
    };
  }, [user, pushLiveNotification]);

  useEffect(() => {
    if (!callSocket || activeId === null) return;
    callSocket.emit('chat:join', activeId);
    return () => {
      callSocket.emit('chat:leave', activeId);
    };
  }, [callSocket, activeId]);

  // Register Web FCM token when notifications are permitted; if installed as PWA/app on Android, ask once on open
  useEffect(() => {
    if (!user) return;
    if (notifStatus === 'granted') {
      void initWebFcmAndRegister(user.id, ({ title, body, conversationId }) => {
        pushLiveNotification({
          id: `fcm-${conversationId || 0}-${Date.now()}`,
          title,
          body,
          conversationId: conversationId || 0,
          lotNumber: '',
          category: 'message',
        });
      }).then((res) => {
        setFcmStatusText(res.ok ? 'Device Registered' : res.reason || 'Registration failed');
      });
      return;
    }
    const isStandalone =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)')?.matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true);
    if (isStandalone && notifStatus === 'default') {
      void requestNotificationPermission()
        .then((perm) => setNotifStatus(perm))
        .catch(() => {});
    }
  }, [user, notifStatus]);

  const handleStartDirectCall = async (targetUser: DirectoryUser, callType: 'audio' | 'video') => {
    try {
      const res = await initiateDirectCall(targetUser.id, callType);
      setActiveDirectCall({
        callId: res.call.callId,
        mode: 'outgoing',
        callType,
        peerId: targetUser.id,
        peerName: targetUser.fullName,
        peerDepartment: targetUser.department,
        roomName: res.call.roomName,
        livekitEnabled: res.livekitEnabled,
        livekitUrl: res.url,
        livekitToken: res.token,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start call');
    }
  };

  // Fallback poll for incoming calls in case SSE frame was missed or delayed.
  useEffect(() => {
    if (!user || activeCall) return;
    const callPoll = setInterval(() => {
      void fetchPendingCalls()
        .then((res) => {
          const invite = res.invites?.[0];
          if (!invite) return;
          const matchingGroup = lotGroups.find(
            (g) => Number(g.conversationId) === Number(invite.conversationId)
          );
          if (!matchingGroup) return;

          playGroupNotificationSound();
          setActiveCall({
            mode: 'incoming',
            callType: invite.callType,
            conversationId: invite.conversationId,
            groupTitle: invite.groupTitle || matchingGroup.groupTitle,
            peerUserId: invite.fromUserId,
            peerName: invite.fromName,
          });
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(callPoll);
  }, [user, activeCall, lotGroups]);
  useEffect(() => {
    if (!user || !inChatView || activeId === null) return;
    const msgPoll = setInterval(() => {
      if (activeIdRef.current !== activeId) return;
      void fetchConversationMessages(activeId, { limit: 50 })
        .then((data) => {
          if (activeIdRef.current !== activeId) return;
          setMessages((prev) => {
            const firstLatestId = data.messages[0]?.id ?? Number.MAX_SAFE_INTEGER;
            const olderKept = prev.filter((m) => m.id < firstLatestId);
            const merged = [...olderKept, ...data.messages];
            if (
              prev.length === merged.length &&
              prev[prev.length - 1]?.id === merged[merged.length - 1]?.id &&
              prev[prev.length - 1]?.content === merged[merged.length - 1]?.content
            ) {
              return prev;
            }
            return merged;
          });
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(msgPoll);
  }, [user, inChatView, activeId]);

  useEffect(() => {
    if (activeId === null) {
      setMessages([]);
      setHasMoreMessages(false);
      setIsLoadingMessages(false);
      return;
    }

    let cancelled = false;
    const cached = messagesCacheRef.current.get(activeId);
    if (cached) {
      setMessages(cached.messages);
      setSeenBy(cached.seenBy);
      setHasMoreMessages(cached.hasMore);
      setIsLoadingMessages(false);
    } else {
      setMessages([]);
      setHasMoreMessages(false);
      setIsLoadingMessages(true);
    }
    fetchConversationMessages(activeId, { limit: 50 })
      .then((data) => {
        if (!cancelled) {
          const nextSeenBy = data.seenBy || [];
          const nextHasMore = Boolean(data.hasMore);
          messagesCacheRef.current.set(activeId, {
            messages: data.messages,
            seenBy: nextSeenBy,
            hasMore: nextHasMore,
          });
          setMessages(data.messages);
          setSeenBy(nextSeenBy);
          setHasMoreMessages(nextHasMore);
          setError(null);
          setUnreadByConvId((prev) => ({ ...prev, [activeId]: 0 }));
          setLotGroups((prev) =>
            prev.map((g) => (g.conversationId === activeId ? { ...g, unreadCount: 0 } : g))
          );
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load messages');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingMessages(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const openChatWithPrompt = async (initialPrompt?: string) => {
    try {
      let targetId = activeId;
      if (targetId === null) {
        const { conversation } = await createConversation('Lot Updates');
        targetId = conversation.id;
        setConversations((prev) => [conversation, ...prev]);
        setActiveId(targetId);
      }
      setInChatView(true);
      if (initialPrompt) {
        await handleSend(initialPrompt, targetId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start chat');
    }
  };

  const handleNewChat = async () => {
    try {
      const { conversation } = await createConversation('Lot Updates');
      setConversations((prev) => [conversation, ...prev]);
      setActiveId(conversation.id);
      setMessages([]);
      setInChatView(true);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create chat');
    }
  };

  const handleDeleteConversation = async (id: number) => {
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeId === id) {
        setActiveId(null);
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete chat');
    }
  };

  const handleLoadOlderMessages = async () => {
    if (activeId === null || isLoadingOlder || !hasMoreMessages || messages.length === 0) return;
    const oldestId = messages[0].id;
    setIsLoadingOlder(true);
    try {
      const data = await fetchConversationMessages(activeId, { limit: 50, beforeId: oldestId });
      const nextHasMore = Boolean(data.hasMore);
      setHasMoreMessages(nextHasMore);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const olderUnique = data.messages.filter((m) => !existingIds.has(m.id));
        const combined = [...olderUnique, ...prev];
        messagesCacheRef.current.set(activeId, {
          messages: combined,
          seenBy,
          hasMore: nextHasMore,
        });
        return combined;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load older messages');
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const handleClearChat = () => {
    if (activeId === null) return;
    setShowClearConfirm(true);
  };

  const confirmClearChat = async () => {
    if (activeId === null || isClearingChat) return;
    setIsClearingChat(true);
    try {
      const res = await clearChatMessages(activeId);
      setMessages(res.messages);
      setError(null);
      setShowClearConfirm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear chat');
      setShowClearConfirm(false);
    } finally {
      setIsClearingChat(false);
    }
  };

  const handleDeleteSingleMessage = async (scope: 'me' | 'everyone') => {
    if (!selectedMessage || activeId === null) return;
    const targetId = selectedMessage.id;
    setSelectedMessage(null);
    try {
      await deleteSingleMessage(activeId, targetId, scope);
      if (scope === 'me') {
        setMessages((prev) => prev.filter((m) => m.id !== targetId));
      } else {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === targetId
              ? { ...m, deleted_for_everyone: 1, content: 'This message was deleted' }
              : m
          )
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete message');
    }
  };

  const handleSend = async (content: string, overrideId?: number) => {
    setError(null);
    setIsSending(true);

    try {
      let targetId = overrideId ?? activeId;
      if (targetId === null) {
        const { conversation } = await createConversation('Lot Updates');
        targetId = conversation.id;
        setConversations((prev) => [conversation, ...prev]);
        setActiveId(targetId);
      }

      const optimisticUserMsg: ChatMessage = {
        id: Date.now(),
        conversation_id: targetId,
        sender_user_id: user?.id ?? null,
        sender_name: user?.fullName ?? null,
        role: 'user',
        content,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUserMsg]);

      const replyId = replyingTo?.id ?? null;
      setReplyingTo(null);
      const { conversation, userMessage, assistantMessage } = await sendChatMessage(
        targetId,
        content,
        replyId
      );

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUserMsg.id),
        userMessage,
        ...(assistantMessage ? [assistantMessage] : []),
      ]);

      setConversations((prev) => [
        conversation,
        ...prev.filter((c) => c.id !== conversation.id),
      ]);

      setBackendOnline(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setIsSending(false);
    }
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setConversations([]);
    setMessages([]);
    setActiveId(null);
    setInChatView(false);
    setShowGroupInfo(false);
    setPreviewPhotoUrl(null);
    setSelectedMessage(null);
    setShowTimelineBar(false);
    setShowChatSearch(false);
    setChatSearchQuery('');
    setActiveTab('chats');
    knownLotsRef.current.clear();
    initialSyncDoneRef.current = false;
    setNewGroupToast(null);
  };

  useEffect(() => {
    if (!user || activeTab !== 'bays') return;
    void fetchDailySummary().then(setDailySummary).catch(() => {});
    void fetchPendingTrackers().then(setPendingTrackers).catch(() => {});
  }, [user, activeTab]);

  const handleToggleReaction = async (messageId: number, emoji: string) => {
    if (activeId === null) return;
    try {
      const res = await toggleMessageReaction(activeId, messageId, emoji);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                reactions: res.reactions.map((r) => ({
                  ...r,
                  reactedByMe: r.users.includes(user?.fullName || ''),
                })),
              }
            : m
        )
      );
    } catch {
      // Ignore transient reaction errors
    }
  };

  const handleTogglePin = async (msg: ChatMessage) => {
    if (activeId === null) return;
    setSelectedMessage(null);
    try {
      const res = await togglePinMessage(activeId, msg.id);
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, ...res.message } : m))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pin message');
    }
  };

  const handleStageUpdate = async (
    lotNumber: string,
    department: string,
    status: 'Completed' | 'Delayed'
  ) => {
    let delayReason = '';
    if (status === 'Delayed') {
      const input = window.prompt(`Enter delay reason for ${department} (Lot ${lotNumber}):`);
      if (input === null) return;
      delayReason = input.trim();
    }
    setStageUpdating(true);
    try {
      await updateLotStageStatus(lotNumber, { department, status, delayReason });
      await syncGroupsAndNotify();
      if (activeId) {
        const data = await fetchConversationMessages(activeId);
        setMessages(data.messages);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update stage');
    } finally {
      setStageUpdating(false);
    }
  };

  const handleExportLotHistory = (group: TimelineGroup) => {
    const stagesRows = (group.allStages || [])
      .map(
        (s) =>
          `<tr><td>${s.department || ''}</td><td>${s.responsiblePerson || 'TBD'}</td><td>${s.startDate || '-'} → ${s.targetDate || '-'}</td><td>${s.status || 'Pending'}</td></tr>`
      )
      .join('');
    const msgRows = messages
      .filter((m) => !m.deleted_for_everyone)
      .map(
        (m) =>
          `<div style="margin:6px 0;padding:6px 10px;border-left:3px solid #1e3a8a;background:#f8fafc;"><strong>${m.sender_name || 'System'}</strong> <span style="color:#64748b;font-size:11px;">(${formatShortTime(m.created_at)})</span><div>${cleanPreviewText(m.content)}</div></div>`
      )
      .join('');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${group.groupTitle} Report</title><style>body{font-family:system-ui,sans-serif;padding:24px;color:#0f172a}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;font-size:13px}th{background:#eff6ff;color:#1e3a8a}</style></head><body><h2>${group.groupTitle}</h2><p><strong>Job Order:</strong> ${group.jobOrderNo} • <strong>Party:</strong> ${group.partyName} • <strong>Brand:</strong> ${group.brand} (${group.garmentType})</p><h3>Timeline Stages</h3><table><thead><tr><th>Stage</th><th>Person</th><th>Dates</th><th>Status</th></tr></thead><tbody>${stagesRows}</tbody></table><h3>Group Log &amp; Messages (${messages.length})</h3>${msgRows}<script>window.print()</script></body></html>`;
    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  if (!authChecked) {
    return (
      <div className="app-frame">
        <div className="auth-scroll" style={{ textAlign: 'center', color: '#475569' }}>
          Loading Ambulance Lot...
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPortal onSuccess={(loggedInUser) => setUser(loggedInUser)} />;
  }

  const userInitials = getInitials(user.fullName);
  const totalPendingTasks = lotGroups.reduce((sum, g) => sum + g.pendingCount, 0);
  const aiOnlyConversations = conversations.filter((c) => c.group_type !== 'lot_group');
  const activeConversation = conversations.find((c) => c.id === activeId);
  const activeLotGroup = lotGroups.find((g) => g.conversationId === activeId);
  const isWhatsAppGroup =
    activeConversation?.group_type === 'lot_group' || Boolean(activeLotGroup);

  const groupMembers: Array<{ name: string; role: string; isYou: boolean }> = [];
  if (activeLotGroup) {
    const memberMap = new Map<string, { name: string; roles: Set<string>; isYou: boolean }>();
    const addMember = (rawName: string | undefined, roleLabel: string) => {
      const cleanName = String(rawName || '').trim();
      if (!cleanName || cleanName.toUpperCase() === 'TBD' || cleanName === '-') return;
      const key = cleanName.toLowerCase();
      const isYou =
        key === user.fullName.trim().toLowerCase() ||
        key === user.username.trim().toLowerCase();
      if (!memberMap.has(key)) {
        memberMap.set(key, { name: cleanName, roles: new Set(), isYou });
      }
      memberMap.get(key)!.roles.add(roleLabel);
    };

    for (const stage of activeLotGroup.allStages || []) {
      addMember(stage.responsiblePerson, stage.department || 'Stage');
    }
    addMember(activeLotGroup.primaryFollowUp, 'Primary Follow-up');
    addMember(activeLotGroup.supportFollowUp, 'Support Follow-up');
    addMember(activeLotGroup.approvalBy, 'Approval');

    // Default group members added to every lot group
    addMember('Mohit Goyal', 'Admin');
    addMember('Pintu', 'Manager');
    addMember('Deepak', 'Manager');
    addMember('Sahil', 'Manager');
    addMember('Ea', 'EA');
    addMember('Vikas', 'Fabric');
    addMember('Rashmi', 'Accessory');
    addMember('Pooja', 'Accessory');

    for (const entry of memberMap.values()) {
      groupMembers.push({
        name: entry.name,
        role: Array.from(entry.roles).join(', '),
        isYou: entry.isYou,
      });
    }
  }

  const groupParticipants =
    groupMembers.length > 0
      ? groupMembers.map((m) => (m.isYou ? 'You' : m.name)).join(', ')
      : '';

  const cleanSearch = chatSearchQuery.trim().toLowerCase();
  const matchedMessageIds = cleanSearch
    ? messages
        .filter((m) => m.content.toLowerCase().includes(cleanSearch))
        .map((m) => m.id)
    : [];
  const safeMatchIdx =
    matchedMessageIds.length > 0 ? Math.min(searchMatchIdx, matchedMessageIds.length - 1) : 0;
  const activeSearchMessageId =
    jumpToMessageId ?? (matchedMessageIds.length > 0 ? matchedMessageIds[safeMatchIdx] : null);

  return (
    <div className={`app-frame ${inChatView ? 'in-chat' : 'in-hub'}`}>
      <main className="chat-panel" style={{ order: 2 }}>
        {activeId === null ? (
          <div className="desktop-empty-chat">
            <div className="desktop-empty-icon">
              <IconMessage size={30} />
            </div>
            <h2 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-primary)', marginBottom: '0.35rem' }}>
              Ambulance Lot Messaging
            </h2>
            <p style={{ fontSize: '0.88rem', maxWidth: 320, lineHeight: 1.5 }}>
              Select a Lot Group or conversation from the left panel to view timelines, POs, challans, RGPs, or start a call.
            </p>
          </div>
        ) : (
        <div className={`chat-view ${isWhatsAppGroup ? 'whatsapp-group' : ''}`}>
          <header className="chat-header">
            <div className="chat-header-left">
              <button
                type="button"
                className="back-btn"
                onClick={() => {
                  setShowGroupInfo(false);
                  setShowChatSearch(false);
                  setChatSearchQuery('');
                  setInChatView(false);
                }}
                aria-label="Back to home"
              >
                <IconArrowLeft size={18} />
              </button>
              <div
                className="chat-header-clickable"
                role={isWhatsAppGroup ? 'button' : undefined}
                tabIndex={isWhatsAppGroup ? 0 : undefined}
                onClick={() => {
                  if (isWhatsAppGroup) setShowGroupInfo(true);
                }}
                onKeyDown={(e) => {
                  if (isWhatsAppGroup && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    setShowGroupInfo(true);
                  }
                }}
              >
                <div
                  className="avatar-circle"
                  style={{
                    width: 38,
                    height: 38,
                    flexShrink: 0,
                    overflow: 'hidden',
                    background: isWhatsAppGroup
                      ? 'linear-gradient(135deg, #dc2626 0%, #f97316 100%)'
                      : undefined,
                  }}
                  onClick={(e) => {
                    if (isWhatsAppGroup && activeLotGroup?.imageUrl) {
                      e.stopPropagation();
                      setPreviewPhotoUrl(activeLotGroup.imageUrl);
                    }
                  }}
                >
                  {isWhatsAppGroup && activeLotGroup?.imageUrl ? (
                    <img
                      src={activeLotGroup.imageUrl}
                      alt={activeLotGroup.groupTitle}
                      className="header-lot-img"
                      referrerPolicy="no-referrer"
                    />
                  ) : isWhatsAppGroup ? (
                    <IconAlert size={19} />
                  ) : (
                    <IconMessage size={19} />
                  )}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="chat-header-title">
                    {activeConversation
                      ? activeConversation.title
                      : activeLotGroup
                        ? activeLotGroup.groupTitle
                        : 'Lot Updates'}
                  </div>
                  <div className="chat-header-sub">
                    {isSending
                      ? 'typing...'
                      : isWhatsAppGroup
                        ? groupParticipants || 'Tap for group members'
                        : backendOnline
                          ? 'Online'
                          : 'Offline'}
                  </div>
                </div>
              </div>
            </div>

            {isWhatsAppGroup && activeLotGroup ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', flexShrink: 0 }}>
                <button
                  type="button"
                  className="circle-icon-btn"
                  aria-label="Search messages"
                  title="Search messages"
                  onClick={() => {
                    setShowChatSearch((prev) => !prev);
                    setChatSearchQuery('');
                    setSearchMatchIdx(0);
                  }}
                >
                  <IconSearch size={16} />
                </button>
                <button
                  type="button"
                  className="circle-icon-btn"
                  aria-label="Voice call"
                  title="Voice call"
                  onClick={() =>
                    setActiveCall({
                      mode: 'outgoing',
                      callType: 'audio',
                      conversationId: activeLotGroup.conversationId,
                      groupTitle: activeLotGroup.groupTitle,
                      peerName: activeLotGroup.groupTitle,
                    })
                  }
                >
                  <IconPhone size={17} />
                </button>
                <button
                  type="button"
                  className="circle-icon-btn"
                  aria-label="Video call"
                  title="Video call"
                  onClick={() =>
                    setActiveCall({
                      mode: 'outgoing',
                      callType: 'video',
                      conversationId: activeLotGroup.conversationId,
                      groupTitle: activeLotGroup.groupTitle,
                      peerName: activeLotGroup.groupTitle,
                    })
                  }
                >
                  <IconVideo size={17} />
                </button>
                <button
                  type="button"
                  className="circle-icon-btn"
                  aria-label="Clear chat"
                  title="Clear chat"
                  onClick={() => void handleClearChat()}
                >
                  <IconTrash size={16} />
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexShrink: 0 }}>
                <button
                  type="button"
                  className="circle-icon-btn"
                  aria-label="Search messages"
                  title="Search messages"
                  onClick={() => {
                    setShowChatSearch((prev) => !prev);
                    setChatSearchQuery('');
                    setSearchMatchIdx(0);
                  }}
                >
                  <IconSearch size={16} />
                </button>
                <button
                  type="button"
                  className="circle-icon-btn"
                  aria-label="Clear chat"
                  title="Clear chat"
                  onClick={() => void handleClearChat()}
                >
                  <IconTrash size={16} />
                </button>
                <button
                  type="button"
                  className="circle-icon-btn"
                  onClick={() => void handleNewChat()}
                  aria-label="New chat"
                  title="New chat"
                >
                  <IconEdit size={17} />
                </button>
              </div>
            )}
          </header>

          {showChatSearch && (
            <div className="chat-search-bar">
              <input
                type="search"
                autoFocus
                className="chat-search-input"
                placeholder="Search messages..."
                value={chatSearchQuery}
                onChange={(e) => {
                  setChatSearchQuery(e.target.value);
                  setSearchMatchIdx(0);
                }}
              />
              {chatSearchQuery.trim() && (
                <span className="chat-search-count">
                  {matchedMessageIds.length > 0
                    ? `${safeMatchIdx + 1}/${matchedMessageIds.length}`
                    : '0/0'}
                </span>
              )}
              <button
                type="button"
                className="chat-search-nav"
                disabled={matchedMessageIds.length === 0}
                onClick={() =>
                  setSearchMatchIdx((prev) =>
                    prev <= 0 ? matchedMessageIds.length - 1 : prev - 1
                  )
                }
                aria-label="Previous match"
              >
                ↑
              </button>
              <button
                type="button"
                className="chat-search-nav"
                disabled={matchedMessageIds.length === 0}
                onClick={() =>
                  setSearchMatchIdx((prev) =>
                    prev >= matchedMessageIds.length - 1 ? 0 : prev + 1
                  )
                }
                aria-label="Next match"
              >
                ↓
              </button>
              <button
                type="button"
                className="chat-search-nav"
                onClick={() => {
                  setShowChatSearch(false);
                  setChatSearchQuery('');
                }}
                aria-label="Close search"
              >
                ✕
              </button>
            </div>
          )}

          {isWhatsAppGroup && activeLotGroup?.groupApprovalStatus === 'pending_approval' && (
            <div className="group-approval-banner">
              <div className="group-approval-copy">
                <div className="group-approval-title">Admin Approval Required</div>
                <div className="group-approval-sub">
                  Only you can see this group right now. Approve to finalize and notify all members.
                </div>
              </div>
              {(user.username === 'supervisor27' ||
                user.fullName.toLowerCase().includes('mohit goyal')) && (
                <button
                  type="button"
                  className="group-approval-btn"
                  disabled={approvingLotNo === activeLotGroup.lotNumber}
                  onClick={() => {
                    const targetLot = activeLotGroup.lotNumber;
                    setApprovingLotNo(targetLot);
                    void approveLotGroup(targetLot)
                      .then(() => {
                        setLotGroups((prev) =>
                          prev.map((g) =>
                            g.lotNumber === targetLot
                              ? { ...g, groupApprovalStatus: 'approved' }
                              : g
                          )
                        );
                        if (activeId) {
                          void fetchConversationMessages(activeId).then((d) =>
                            setMessages(d.messages)
                          );
                        }
                      })
                      .catch((err) => {
                        setError(err instanceof Error ? err.message : 'Failed to approve group');
                      })
                      .finally(() => setApprovingLotNo(null));
                  }}
                >
                  {approvingLotNo === activeLotGroup.lotNumber
                    ? 'Approving...'
                    : 'Approve & Notify All'}
                </button>
              )}
            </div>
          )}

          {isWhatsAppGroup && activeLotGroup?.imageUrl && (
            <div className="pinned-lot-bar">
              <button
                type="button"
                className="pinned-lot-thumb-btn"
                onClick={() => setPreviewPhotoUrl(activeLotGroup.imageUrl!)}
                aria-label="Preview lot photo"
              >
                <img
                  src={activeLotGroup.imageUrl}
                  alt={activeLotGroup.groupTitle}
                  className="pinned-lot-thumb"
                  referrerPolicy="no-referrer"
                />
              </button>
              <div className="pinned-lot-info">
                <div className="pinned-lot-title">
                  {activeLotGroup.jobOrderNo || activeLotGroup.groupTitle} • {activeLotGroup.brand}
                </div>
                <div className="pinned-lot-sub">
                  {activeLotGroup.garmentType} • {activeLotGroup.partyName}
                </div>
              </div>
              <button
                type="button"
                className="pinned-lot-view-btn"
                onClick={() => setPreviewPhotoUrl(activeLotGroup.imageUrl!)}
              >
                View Photo
              </button>
            </div>
          )}

          {showGroupInfo && activeLotGroup && (
            <div
              className="group-info-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Group Profile"
              onClick={() => setShowGroupInfo(false)}
            >
              <div className="group-info-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="group-info-header">
                  <div>
                    <div className="group-info-title">{activeLotGroup.groupTitle}</div>
                    <div className="group-info-sub">
                      {activeLotGroup.jobOrderNo} • {activeLotGroup.brand} ({activeLotGroup.garmentType})
                    </div>
                  </div>
                  <button
                    type="button"
                    className="circle-icon-btn"
                    style={{ background: '#f1f5f9', color: '#0f172a' }}
                    onClick={() => setShowGroupInfo(false)}
                    aria-label="Close group profile"
                  >
                    ✕
                  </button>
                </div>

                <div className="group-profile-scroll">
                  {activeLotGroup.imageUrl && (
                    <button
                      type="button"
                      className="chat-photo-link"
                      style={{ width: '100%', padding: 0, cursor: 'pointer', background: 'transparent' }}
                      onClick={() => setPreviewPhotoUrl(activeLotGroup.imageUrl!)}
                    >
                      <img
                        src={activeLotGroup.imageUrl}
                        alt={activeLotGroup.groupTitle}
                        className="chat-photo-img"
                        style={{ maxHeight: 180 }}
                        referrerPolicy="no-referrer"
                      />
                    </button>
                  )}

                  <div className="group-members-heading">Job Order Details</div>
                  <table className="jo-table">
                    <tbody>
                      {[
                        ['Job Order No', activeLotGroup.jobOrderNo],
                        ['Lot Number', activeLotGroup.lotNumber],
                        ['Priority', String(activeLotGroup.jobOrder?.['Priority'] || activeLotGroup.lotType || '')],
                        ['Order Date', String(activeLotGroup.jobOrder?.['Date'] || '')],
                        ['Party Name', activeLotGroup.partyName],
                        ['Brand', activeLotGroup.brand],
                        ['Garment', activeLotGroup.garmentType],
                        ['Fabric', activeLotGroup.fabric],
                        ['Style', String(activeLotGroup.jobOrder?.['Style'] || '')],
                        [
                          'Quantity',
                          activeLotGroup.jobOrder?.['Quantity']
                            ? `${activeLotGroup.jobOrder['Quantity']} ${activeLotGroup.jobOrder['Unit'] || ''}`.trim()
                            : '',
                        ],
                        [
                          'Shade',
                          activeLotGroup.jobOrder?.['Shade']
                            ? String(activeLotGroup.jobOrder['Shade']).replace(/\s*,\s*/g, ', ')
                            : '',
                        ],
                        [
                          'Size',
                          activeLotGroup.jobOrder?.['Size']
                            ? String(activeLotGroup.jobOrder['Size']).replace(/\s*,\s*/g, ', ')
                            : '',
                        ],
                        [
                          'Section / Season',
                          [activeLotGroup.jobOrder?.['Section'], activeLotGroup.jobOrder?.['Season']]
                            .filter(Boolean)
                            .join(' / '),
                        ],
                        ['Pattern', String(activeLotGroup.jobOrder?.['Pattern'] || '')],
                        [
                          'Embroidery',
                          activeLotGroup.jobOrder?.['Emb'] &&
                          String(activeLotGroup.jobOrder['Emb']).toUpperCase() !== 'NA'
                            ? `${activeLotGroup.jobOrder['Emb']}${activeLotGroup.jobOrder['Emb Details'] ? ` (${activeLotGroup.jobOrder['Emb Details']})` : ''}`
                            : '',
                        ],
                        [
                          'Printing',
                          activeLotGroup.jobOrder?.['Printing'] &&
                          String(activeLotGroup.jobOrder['Printing']).toUpperCase() !== 'NA'
                            ? `${activeLotGroup.jobOrder['Printing']}${activeLotGroup.jobOrder['Printing Details'] ? ` (${activeLotGroup.jobOrder['Printing Details']})` : ''}`
                            : '',
                        ],
                        ['Submitted By', String(activeLotGroup.jobOrder?.['Submitted By'] || '')],
                        [
                          'Planned Days',
                          activeLotGroup.totalPlannedDays
                            ? `${Number(activeLotGroup.totalPlannedDays)} Days`
                            : '',
                        ],
                        ['Approval', activeLotGroup.approvalStatus],
                        ['Remarks', activeLotGroup.remarks],
                      ]
                        .filter(([, val]) => Boolean(String(val || '').trim()))
                        .map(([label, val]) => (
                          <tr
                            key={String(label)}
                            className={label === 'Remarks' ? 'jo-remarks-row' : undefined}
                          >
                            <th>{label}</th>
                            <td
                              className={
                                label === 'Priority' &&
                                String(val).toUpperCase().includes('URGENT')
                                  ? 'jo-urgent-val'
                                  : undefined
                              }
                            >
                              {String(val)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>

                  {activeLotGroup.accessories &&
                    activeLotGroup.accessories.filter((a) => a && a.name).length > 0 && (
                      <>
                        <div className="group-members-heading">Accessories</div>
                        <table className="jo-table">
                          <thead>
                            <tr>
                              <th>Item &amp; Spec</th>
                              <th>Supervisor</th>
                            </tr>
                          </thead>
                          <tbody>
                            {activeLotGroup.accessories
                              .filter((a) => a && a.name)
                              .map((acc, idx) => (
                                <tr key={idx}>
                                  <td>
                                    {acc.name}
                                    {acc.qtySpec ? ` x${acc.qtySpec}` : ''}
                                    {acc.notes ? ` (${acc.notes.trim()})` : ''}
                                  </td>
                                  <td style={{ width: '32%', fontWeight: 600, color: '#1e3a8a' }}>
                                    {acc.supervisor || '-'}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </>
                    )}

                  <div className="group-members-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Group Members ({groupMembers.length})</span>
                    {activeLotGroup && (
                      <button
                        type="button"
                        className="section-link"
                        onClick={() => handleExportLotHistory(activeLotGroup)}
                      >
                        Export Lot Report ↗
                      </button>
                    )}
                  </div>

                  <div className="group-members-list">
                    {groupMembers.map((member) => (
                      <div key={member.name} className="group-member-row">
                        <div className="group-member-avatar">{getInitials(member.name)}</div>
                        <div className="group-member-body">
                          <div className="group-member-name">
                            <span>{member.name}</span>
                            {member.isYou && <span className="you-badge">You</span>}
                          </div>
                          <div className="group-member-role">{member.role}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {isWhatsAppGroup && activeLotGroup?.timelineSummary && (
            <div className={`pinned-timeline-wrap ${activeLotGroup.timelineSummary.overallStatus}`}>
              <button
                type="button"
                className="pinned-timeline-bar"
                onClick={() => setShowTimelineBar((prev) => !prev)}
              >
                <div className="pinned-tl-left">
                  <div className="pinned-tl-top">
                    <span className="pinned-tl-title">
                      {activeLotGroup.timelineSummary.myStage
                        ? `${activeLotGroup.timelineSummary.myStage.department}: ${activeLotGroup.timelineSummary.myStage.period}`
                        : 'Lot Timeline'}
                    </span>
                  </div>
                  <div className="pinned-tl-sub">
                    {activeLotGroup.timelineSummary.headline}
                  </div>
                </div>
                <div className="pinned-tl-right">
                  <span className={`pinned-tl-pill ${activeLotGroup.timelineSummary.overallStatus}`}>
                    {activeLotGroup.timelineSummary.overallStatus === 'inside_timeline'
                      ? 'Inside Timeline'
                      : activeLotGroup.timelineSummary.overallStatus === 'delayed'
                        ? 'Delayed'
                        : activeLotGroup.timelineSummary.overallStatus === 'on_track'
                          ? 'On Track'
                          : 'Pending'}
                  </span>
                  <span className="pinned-tl-chevron">{showTimelineBar ? '▲' : '▼'}</span>
                </div>
              </button>

              {showTimelineBar && (
                <div className="pinned-tl-drawer">
                  <table className="jo-table tl-table">
                    <thead>
                      <tr>
                        <th>Stage</th>
                        <th>Committed</th>
                        <th>Check</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeLotGroup.timelineSummary.stages.map((st, idx) => (
                        <tr key={idx} className={st.isMine ? 'tl-row-you' : undefined}>
                          <td>
                            <div className="tl-dept">{st.department}</div>
                            <span style={{ fontSize: '0.68rem', color: '#475569' }}>
                              {st.responsiblePerson}
                            </span>
                          </td>
                          <td>{st.period}</td>
                          <td>
                            <span className={`tl-check-badge ${st.timelineState}`}>{st.note}</span>
                            {st.isMine && (
                              <div className="stage-action-row">
                                <button
                                  type="button"
                                  className="stage-action-btn done"
                                  disabled={stageUpdating}
                                  onClick={() =>
                                    void handleStageUpdate(
                                      activeLotGroup.lotNumber,
                                      st.department,
                                      'Completed'
                                    )
                                  }
                                >
                                  ✓ Done
                                </button>
                                <button
                                  type="button"
                                  className="stage-action-btn delay"
                                  disabled={stageUpdating}
                                  onClick={() =>
                                    void handleStageUpdate(
                                      activeLotGroup.lotNumber,
                                      st.department,
                                      'Delayed'
                                    )
                                  }
                                >
                                  ! Delay
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {(() => {
            const pinnedMsgs = messages.filter((m) => Boolean(m.is_pinned) && !m.deleted_for_everyone);
            if (pinnedMsgs.length === 0) return null;
            const latestPin = pinnedMsgs[pinnedMsgs.length - 1];
            return (
              <div
                className="pinned-msg-banner"
                onClick={() => setJumpToMessageId(latestPin.id)}
              >
                <span className="pinned-msg-label">PINNED ({pinnedMsgs.length})</span>
                <span className="pinned-msg-text" style={{ flex: 1 }}>
                  {cleanPreviewText(latestPin.content).slice(0, 70)}
                </span>
                <button
                  type="button"
                  className="reply-preview-close"
                  style={{ color: '#b45309', fontSize: '0.72rem', flexShrink: 0 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleTogglePin(latestPin);
                  }}
                  aria-label="Unpin message"
                  title="Unpin message"
                >
                  Unpin ✕
                </button>
              </div>
            );
          })()}

          <MessageList
            messages={messages}
            seenBy={seenBy}
            typingUsers={activeId ? typingByConvId[activeId] || [] : []}
            isSending={isSending}
            isLoading={isLoadingMessages}
            hasMoreMessages={hasMoreMessages}
            isLoadingOlder={isLoadingOlder}
            onLoadOlderMessages={() => void handleLoadOlderMessages()}
            isGroupChat={isWhatsAppGroup}
            currentUserId={user.id}
            searchQuery={chatSearchQuery}
            activeSearchMessageId={activeSearchMessageId}
            onQuickPrompt={(prompt) => void handleSend(prompt)}
            onPhotoClick={(url) => setPreviewPhotoUrl(url)}
            onMessageSelect={(msg) => setSelectedMessage(msg)}
            onJumpToMessage={(msgId) => setJumpToMessageId(msgId)}
            onToggleReaction={(msgId, emoji) => void handleToggleReaction(msgId, emoji)}
          />

          {selectedMessage && (
            <div
              className="group-info-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Message Options"
              onClick={() => setSelectedMessage(null)}
            >
              <div className="msg-action-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="msg-action-preview">
                  {cleanPreviewText(selectedMessage.content).slice(0, 80)}
                </div>
                <div className="reaction-sheet-row">
                  {['👍', '✅', '⚠️'].map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="reaction-sheet-btn"
                      onClick={() => {
                        void handleToggleReaction(selectedMessage.id, emoji);
                        setSelectedMessage(null);
                      }}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => {
                    setReplyingTo(selectedMessage);
                    setSelectedMessage(null);
                  }}
                >
                  Reply to message
                </button>
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => {
                    void navigator.clipboard?.writeText(cleanPreviewText(selectedMessage.content)).catch(() => {});
                    setSelectedMessage(null);
                  }}
                >
                  Copy text
                </button>
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => void handleTogglePin(selectedMessage)}
                >
                  {selectedMessage.is_pinned ? 'Unpin message' : 'Pin message'}
                </button>
                {(selectedMessage.sender_user_id != null
                  ? Number(selectedMessage.sender_user_id) === Number(user.id)
                  : selectedMessage.role === 'user') && (
                  <>
                    <button
                      type="button"
                      className="msg-action-btn danger"
                      onClick={() => void handleDeleteSingleMessage('everyone')}
                    >
                      Delete for everyone
                    </button>
                    <button
                      type="button"
                      className="msg-action-btn"
                      onClick={() => void handleDeleteSingleMessage('me')}
                    >
                      Delete for me
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="msg-action-btn cancel"
                  onClick={() => setSelectedMessage(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {showClearConfirm && (
            <div
              className="confirm-modal-overlay"
              role="dialog"
              aria-modal="true"
              aria-labelledby="clear-chat-title"
              onClick={() => !isClearingChat && setShowClearConfirm(false)}
            >
              <div className="confirm-modal-card" onClick={(e) => e.stopPropagation()}>
                <div className="confirm-modal-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6" />
                    <path d="M14 11v6" />
                    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                  </svg>
                </div>
                <h3 id="clear-chat-title" className="confirm-modal-title">
                  Clear Chat Messages?
                </h3>
                <p className="confirm-modal-desc">
                  Personal messages in this chat will be cleared from your view. Auto-generated
                  Timeline, Job Order, Cutting &amp; PO updates will stay intact.
                </p>
                <div className="confirm-modal-actions">
                  <button
                    type="button"
                    className="confirm-modal-btn cancel"
                    disabled={isClearingChat}
                    onClick={() => setShowClearConfirm(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="confirm-modal-btn danger"
                    disabled={isClearingChat}
                    onClick={() => void confirmClearChat()}
                  >
                    {isClearingChat ? 'Clearing...' : 'Clear Chat'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {previewPhotoUrl && (
            <div
              className="photo-modal-overlay"
              role="dialog"
              aria-modal="true"
              aria-label="Lot Photo Preview"
              onClick={() => setPreviewPhotoUrl(null)}
            >
              <div className="photo-modal-box" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="photo-modal-close"
                  onClick={() => setPreviewPhotoUrl(null)}
                  aria-label="Close photo"
                >
                  ✕
                </button>
                <img src={previewPhotoUrl} alt="Lot Preview" className="photo-modal-img" referrerPolicy="no-referrer" />
              </div>
            </div>
          )}

          <MessageComposer
            disabled={isSending}
            isGroupChat={isWhatsAppGroup}
            groupMembers={groupMembers}
            replyingTo={replyingTo}
            onCancelReply={() => setReplyingTo(null)}
            onTyping={(isTyping) => {
              if (callSocket && activeId) {
                callSocket.emit('chat:typing', { conversationId: activeId, isTyping });
              }
            }}
            error={error}
            onDismissError={() => setError(null)}
            onSend={(text) => handleSend(text)}
          />
        </div>
        )}
      </main>

      <aside className="hub-panel" style={{ order: 1 }}>
      <div className="hub-scroll">
        {/* Top Profile Header */}
        <header className="top-bar">
          <div className="profile-group">
            <div className="avatar-wrap">
              <div className="avatar-circle" style={{ fontSize: '0.92rem', fontWeight: 800 }}>
                {userInitials}
              </div>
              <span className={`online-badge-dot ${backendOnline === false ? 'offline' : ''}`} />
            </div>
            <div>
              <div className="profile-title">{user.fullName}</div>
              <div className="profile-sub">
                <span
                  className={`sub-dot ${
                    backendOnline === false || streamStatus === 'reconnecting' ? 'offline' : ''
                  }`}
                />
                <span>
                  {user.department} • {streamStatus === 'live' ? 'Live' : streamStatus === 'reconnecting' ? 'Reconnecting...' : `${user.shift} Shift`}
                </span>
              </div>
            </div>
          </div>

          <div className="top-actions">
            <button
              type="button"
              className="circle-icon-btn"
              aria-label="Voice & Video Calls"
              title="1-to-1 Calls & Call History"
              onClick={() => setActiveTab((prev) => (prev === 'calls' ? 'chats' : 'calls'))}
            >
              <IconPhone size={17} />
            </button>
            <button
              type="button"
              className="circle-icon-btn"
              aria-label="Ask AI about my lots"
              onClick={() => void openChatWithPrompt('My lots')}
            >
              <IconSearch size={17} />
            </button>
            <button
              type="button"
              className="circle-icon-btn"
              aria-label="Urgent alerts"
              onClick={() => setActiveTab('alerts')}
            >
              <IconBell size={17} />
              {(unreadNotifCount > 0 || totalPendingTasks > 0) && (
                <span className="notif-pill">{unreadNotifCount || totalPendingTasks}</span>
              )}
            </button>
          </div>
        </header>

        {notifStatus !== 'granted' && !notifPromptDismissed && (
          <div className="notif-prompt-banner" role="region" aria-label="Enable notifications">
            <div className="notif-prompt-icon">
              <IconBell size={15} />
            </div>
            <div className="notif-prompt-copy">
              <div className="notif-prompt-title">
                {notifStatus === 'denied'
                  ? 'Notifications Blocked'
                  : notifStatus === 'unsupported'
                    ? 'Install App for Alerts'
                    : 'Enable Notifications'}
              </div>
              <div className="notif-prompt-sub">
                {notifStatus === 'denied'
                  ? 'Allow Notifications in browser/app Site Settings, then reload'
                  : notifStatus === 'unsupported'
                    ? 'On iPhone: Share -> Add to Home Screen'
                    : 'Get real-time lot, PO & call alerts'}
              </div>
            </div>
            <div className="notif-prompt-actions">
              {notifStatus === 'default' && (
                <button
                  type="button"
                  className="notif-prompt-enable-btn"
                  onClick={() => {
                    void requestNotificationPermission().then((perm) => setNotifStatus(perm));
                  }}
                >
                  Enable
                </button>
              )}
              <button
                type="button"
                className="notif-prompt-later-btn"
                aria-label="Dismiss notification prompt"
                onClick={() => setNotifPromptDismissed(true)}
              >
                ✕
              </button>
            </div>
          </div>
        )}

        {activeTab === 'chats' && (
          <>
            {/* Quick KPI Filter Strip */}
            {(() => {
              const delayedCount = lotGroups.filter(
                (g) => g.timelineSummary?.overallStatus === 'delayed'
              ).length;
              const unreadGroupsCount = lotGroups.filter(
                (g) => (unreadByConvId[g.conversationId] ?? g.unreadCount ?? 0) > 0
              ).length;
              return (
                <div className="home-filter-strip">
                  <button
                    type="button"
                    className={`home-filter-pill ${homeFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setHomeFilter('all')}
                  >
                    All Lots <span>{lotGroups.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`home-filter-pill danger ${homeFilter === 'delayed' ? 'active' : ''}`}
                    onClick={() => setHomeFilter(homeFilter === 'delayed' ? 'all' : 'delayed')}
                  >
                    Delayed <span>{delayedCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`home-filter-pill unread ${homeFilter === 'unread' ? 'active' : ''}`}
                    onClick={() => setHomeFilter(homeFilter === 'unread' ? 'all' : 'unread')}
                  >
                    Unread <span>{unreadGroupsCount}</span>
                  </button>
                </div>
              );
            })()}

            {/* WhatsApp-Style Lot Groups */}
            <section className="glass-card">
              <div className="section-header">
                <div className="section-title">
                  <span>Lot Groups ({lotGroups.length})</span>
                </div>
                <button
                  type="button"
                  className="section-link"
                  onClick={() => setActiveTab('bays')}
                >
                  View Timelines →
                </button>
              </div>
              <div className="home-search-wrap">
                <span className="home-search-icon" aria-hidden="true">
                  <IconSearch size={15} />
                </span>
                <input
                  type="search"
                  className="home-search-input with-icon"
                  placeholder="Search lot, job order, party, brand, task..."
                  value={homeSearchQuery}
                  onChange={(e) => setHomeSearchQuery(e.target.value)}
                />
              </div>
              <div className="chat-list" style={{ gap: '0.5rem' }}>
                {lotGroups.length === 0 && isLoadingGroups ? (
                  <div className="chats-loading-box" role="status" aria-live="polite">
                    <div className="chats-loading-header">
                      <span className="chat-spinner" />
                      <span>Loading lot chats...</span>
                    </div>
                    <div className="chat-skeleton-card" />
                    <div className="chat-skeleton-card" />
                    <div className="chat-skeleton-card" />
                  </div>
                ) : lotGroups.length === 0 ? (
                  <p style={{ fontSize: '0.84rem', color: '#64748b', padding: '0.35rem 0' }}>
                    No timeline tasks allotted to {user.fullName} right now.
                  </p>
                ) : (
                  lotGroups
                    .filter((group) => {
                      if (
                        homeFilter === 'delayed' &&
                        group.timelineSummary?.overallStatus !== 'delayed'
                      ) {
                        return false;
                      }
                      if (
                        homeFilter === 'unread' &&
                        (unreadByConvId[group.conversationId] ?? group.unreadCount ?? 0) <= 0
                      ) {
                        return false;
                      }
                      const q = homeSearchQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        group.lotNumber.toLowerCase().includes(q) ||
                        group.groupTitle.toLowerCase().includes(q) ||
                        group.jobOrderNo.toLowerCase().includes(q) ||
                        group.partyName.toLowerCase().includes(q) ||
                        group.brand.toLowerCase().includes(q) ||
                        group.garmentType.toLowerCase().includes(q) ||
                        group.myTasks.some((t) => t.department.toLowerCase().includes(q))
                      );
                    })
                    .map((group) => {
                    const isUrgent = group.lotType.toUpperCase().includes('URGENT');
                    const isDelayed = group.timelineSummary?.overallStatus === 'delayed';
                    const stages = group.timelineSummary?.stages || [];
                    const validStages = stages.filter(
                      (s) => !s.department.toLowerCase().includes('ready to dispatch')
                    );
                    const doneCount = validStages.filter(
                      (s) => s.timelineState === 'done_on_time' || s.timelineState === 'done_late'
                    ).length;
                    const pct =
                      validStages.length > 0
                        ? Math.round((doneCount / validStages.length) * 100)
                        : 0;
                    return (
                      <div
                        key={group.lotNumber}
                        className={`lot-group-card ${isDelayed ? 'delayed-accent' : 'normal-accent'}`}
                        onClick={() => {
                          setActiveId(group.conversationId);
                          setInChatView(true);
                          setUnreadByConvId((prev) => ({ ...prev, [group.conversationId]: 0 }));
                          setLotGroups((prev) =>
                            prev.map((g) =>
                              g.conversationId === group.conversationId
                                ? { ...g, unreadCount: 0 }
                                : g
                            )
                          );
                        }}
                        role="button"
                        tabIndex={0}
                      >
                        <div
                          className={`lot-badge-icon ${isUrgent ? 'urgent' : 'normal'}`}
                          style={{ overflow: 'hidden' }}
                        >
                          {group.imageUrl ? (
                            <img
                              src={group.imageUrl}
                              alt={group.groupTitle}
                              className="lot-badge-img"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <IconAlert size={19} />
                          )}
                        </div>
                        <div className="chat-row-body">
                          <div className="chat-row-top">
                            <span className="chat-row-name">{group.groupTitle}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              {group.groupApprovalStatus === 'pending_approval' && (
                                <span className="pending-approval-badge">Pending Approval</span>
                              )}
                              {(() => {
                                const unreadCount =
                                  unreadByConvId[group.conversationId] ?? group.unreadCount ?? 0;
                                return unreadCount > 0 ? (
                                  <span className="wa-unread-badge">{unreadCount}</span>
                                ) : null;
                              })()}
                            </div>
                          </div>
                          <div className="chat-row-preview">
                            {group.jobOrderNo ? `${group.jobOrderNo} • ` : ''}
                            {group.brand} {group.garmentType} •{' '}
                            {group.myTasks.map((t) => t.department).join(', ') || 'Follow-up'}
                          </div>
                          {validStages.length > 0 && (
                            <div className="lot-progress-wrap">
                              <div className="lot-progress-track">
                                <div
                                  className={`lot-progress-fill ${isDelayed ? 'delayed' : ''}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="lot-progress-label">
                                {doneCount}/{validStages.length}
                              </span>
                              <span className={`lot-mini-status ${isDelayed ? 'delayed' : 'ontrack'}`}>
                                {isDelayed ? 'Delayed' : `${pct}%`}
                              </span>
                            </div>
                          )}
                        </div>
                        <IconChevronRight size={16} style={{ color: '#94a3b8', flexShrink: 0 }} />
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Direct Lot Chats (non-lot conversations) */}
            <section className="glass-card">
              <div className="section-header">
                <div className="section-title">
                  <span>Quick Lot Lookup</span>
                </div>
                <button
                  type="button"
                  className="section-link"
                  onClick={() => void handleNewChat()}
                >
                  + New Chat
                </button>
              </div>
              <div className="chat-list">
                {aiOnlyConversations.length === 0 ? (
                  <div
                    className="chat-row"
                    onClick={() => void openChatWithPrompt('My lots')}
                    role="button"
                    tabIndex={0}
                  >
                    <div className="chat-row-avatar">
                      <IconMessage size={20} />
                    </div>
                    <div className="chat-row-body">
                      <div className="chat-row-top">
                        <span className="chat-row-name">Lot Command Desk</span>
                        <span className="chat-row-time">Online</span>
                      </div>
                      <div className="chat-row-preview">
                        Tap to view lot summary or check a lot number
                      </div>
                    </div>
                  </div>
                ) : (
                  aiOnlyConversations.map((conv) => (
                    <div
                      key={conv.id}
                      className="chat-row"
                      onClick={() => {
                        setActiveId(conv.id);
                        setInChatView(true);
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="chat-row-avatar">
                        <IconMessage size={20} />
                      </div>
                      <div className="chat-row-body">
                        <div className="chat-row-top">
                          <span className="chat-row-name">{conv.title}</span>
                          <span className="chat-row-time">{formatShortTime(conv.updated_at)}</span>
                        </div>
                        <div className="chat-row-preview">
                          {conv.last_message
                            ? cleanPreviewText(conv.last_message)
                            : 'Tap to continue chatting...'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="circle-icon-btn"
                        style={{ width: 30, height: 30, fontSize: '0.78rem' }}
                        aria-label={`Delete ${conv.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteConversation(conv.id);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}

        {activeTab === 'bays' && (
          <section className="bays-grid">
            {dailySummary && (
              <div className="glass-card">
                <div className="section-header" style={{ marginBottom: '0.5rem' }}>
                  <div className="section-title">Daily Summary Digest ({dailySummary.date})</div>
                </div>
                <div className="digest-grid">
                  <div className="digest-stat">
                    <strong>{dailySummary.totalLots}</strong>
                    <span>Active Lots</span>
                  </div>
                  <div className="digest-stat danger">
                    <strong>{dailySummary.delayedLots}</strong>
                    <span>Delayed</span>
                  </div>
                  <div className="digest-stat">
                    <strong>{dailySummary.cuttingDoneLots}</strong>
                    <span>Cutting Done</span>
                  </div>
                  <div className="digest-stat">
                    <strong>{dailySummary.stitchingDoneLots}</strong>
                    <span>Stitching Done</span>
                  </div>
                  <div className="digest-stat warn">
                    <strong>{dailySummary.pendingGatePos}</strong>
                    <span>At Gate POs</span>
                  </div>
                  <div className="digest-stat warn">
                    <strong>{dailySummary.unreturnedRgps}</strong>
                    <span>Open RGPs</span>
                  </div>
                  <div className="digest-stat">
                    <strong>{dailySummary.openChallans}</strong>
                    <span>Open Challans</span>
                  </div>
                </div>
                {dailySummary.bottleneckStages && dailySummary.bottleneckStages.length > 0 && (
                  <div style={{ marginTop: '0.6rem', paddingTop: '0.5rem', borderTop: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                      STAGE BOTTLENECKS
                    </div>
                    <div className="bottleneck-row">
                      {dailySummary.bottleneckStages.slice(0, 6).map((b) => (
                        <span key={b.stage} className="bottleneck-chip">
                          {b.stage}: {b.delayed > 0 ? `${b.delayed} delayed` : `${b.pending} active`}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {pendingTrackers &&
              (pendingTrackers.unreturnedRgps.length > 0 ||
                pendingTrackers.pendingChallans.length > 0) && (
                <div className="glass-card">
                  <div className="section-header" style={{ marginBottom: '0.5rem' }}>
                    <div className="section-title">
                      Pending RGPs ({pendingTrackers.unreturnedRgps.length}) &amp; Challans (
                      {pendingTrackers.pendingChallans.length})
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    {pendingTrackers.unreturnedRgps.map((r) => (
                      <div
                        key={`rgp-${r.lotNumber}-${r.rgpNo}`}
                        className="bay-detail-card"
                        style={{ cursor: r.conversationId ? 'pointer' : 'default' }}
                        onClick={() => {
                          if (r.conversationId) {
                            setActiveId(r.conversationId);
                            setInChatView(true);
                          }
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#0f2557' }}>
                            {r.rgpNo} • LOT {r.lotNumber} ({r.rgpType})
                          </div>
                          <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                            Vendor: {r.vendor || 'N/A'} • Return: {r.expectedReturnDate || 'TBD'}
                          </div>
                        </div>
                        <span
                          className="pending-pill"
                          style={
                            r.daysOverdue > 0
                              ? { background: '#fee2e2', color: '#b91c1c' }
                              : undefined
                          }
                        >
                          {r.daysOverdue > 0 ? `+${r.daysOverdue}d overdue` : r.status}
                        </span>
                      </div>
                    ))}
                    {pendingTrackers.pendingChallans.map((ch) => (
                      <div
                        key={`ch-${ch.lotNumber}-${ch.number}`}
                        className="bay-detail-card"
                        style={{ cursor: ch.conversationId ? 'pointer' : 'default' }}
                        onClick={() => {
                          if (ch.conversationId) {
                            setActiveId(ch.conversationId);
                            setInChatView(true);
                          }
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#0f2557' }}>
                            {ch.number} • LOT {ch.lotNumber} ({ch.department})
                          </div>
                          <div style={{ fontSize: '0.76rem', color: '#64748b' }}>
                            {ch.totalQty} PCS • {ch.date} • By {ch.by || 'Staff'}
                          </div>
                        </div>
                        <span className="pending-pill">In Process</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            <div className="section-header">
              <div className="section-title">My Lot Timelines ({lotGroups.length})</div>
              <button
                type="button"
                className="section-link"
                onClick={() => setShowDispatched((v) => !v)}
              >
                {showDispatched ? 'Hide Dispatched' : 'Show Dispatched'}
              </button>
            </div>
            {lotGroups.length > 0 && (
              <div className="home-filter-strip" style={{ marginBottom: '0.35rem' }}>
                {['ALL', ...Array.from(new Set(lotGroups.map((g) => String(g.brand || '').trim().toUpperCase()).filter(Boolean)))].map(
                  (br) => (
                    <button
                      key={br}
                      type="button"
                      className={`home-filter-pill ${brandFilter === br ? 'active' : ''}`}
                      onClick={() => setBrandFilter(br)}
                    >
                      {br === 'ALL' ? 'All Brands' : br}
                    </button>
                  )
                )}
              </div>
            )}
            {lotGroups.length === 0 ? (
              <div className="glass-card">
                <p style={{ fontSize: '0.86rem', color: '#64748b' }}>
                  No timeline lots assigned to {user.fullName}.
                </p>
              </div>
            ) : (
              lotGroups
                .filter((g) => {
                  if (!showDispatched && (g.timelineSummary as { isDispatched?: boolean } | undefined)?.isDispatched) {
                    return false;
                  }
                  if (brandFilter !== 'ALL' && String(g.brand || '').trim().toUpperCase() !== brandFilter) {
                    return false;
                  }
                  return true;
                })
                .map((group) => (
                <div
                  key={group.lotNumber}
                  className="glass-card"
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    setActiveId(group.conversationId);
                    setInChatView(true);
                  }}
                >
                  <div className="section-header" style={{ marginBottom: '0.45rem' }}>
                    <span style={{ fontWeight: 700, fontSize: '0.96rem', color: '#0f2557' }}>
                      {group.groupTitle}
                    </span>
                    <span className="pending-pill">{group.pendingCount} pending</span>
                  </div>
                  <p style={{ fontSize: '0.8rem', color: '#64748b', marginBottom: '0.5rem' }}>
                    {group.jobOrderNo} • {group.partyName} • {group.brand} ({group.garmentType})
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                    {group.myTasks.map((t, idx) => (
                      <div
                        key={idx}
                        style={{
                          fontSize: '0.8rem',
                          background: '#f8faff',
                          padding: '0.4rem 0.6rem',
                          borderRadius: 10,
                          display: 'flex',
                          justifyContent: 'space-between',
                        }}
                      >
                        <strong>{t.department}</strong>
                        <span style={{ color: '#475569' }}>
                          {t.startDate} → {t.targetDate} ({t.status})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </section>
        )}

        {activeTab === 'calls' && (
          <section className="bays-grid">
            <CallHistoryPanel onStartDirectCall={(u, ct) => void handleStartDirectCall(u, ct)} />
          </section>
        )}

        {activeTab === 'alerts' && (
          <section className="bays-grid">
            <div className="section-header">
              <div className="section-title">
                Live Notifications ({unreadNotifCount} unread)
              </div>
              {notifications.length > 0 && (
                <button
                  type="button"
                  className="section-link"
                  onClick={() =>
                    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
                  }
                >
                  Mark all read
                </button>
              )}
            </div>

            {notifStatus === 'default' && (
              <div className="bay-detail-card" style={{ background: '#eff6ff', borderColor: '#bfdbfe' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#0f2557' }}>
                    Enable Browser &amp; Mobile Push Notifications
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                    Get instant PO, scanner, cutting, and chat alerts even when this tab is in the background.
                  </div>
                </div>
                <button
                  type="button"
                  className="test-sound-btn"
                  style={{ width: 'auto', margin: 0, padding: '0.45rem 0.75rem' }}
                  onClick={() => {
                    void requestNotificationPermission().then((perm) => setNotifStatus(perm));
                  }}
                >
                  Allow
                </button>
              </div>
            )}

            {notifications.length === 0 ? (
              <div className="bay-detail-card" style={{ color: '#64748b', fontSize: '0.84rem' }}>
                No new live notifications yet. POs, scanner scans, cutting, and chat messages will appear here in real time.
              </div>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className="bay-detail-card"
                  style={{
                    cursor: 'pointer',
                    background: n.read ? '#ffffff' : '#f0f7ff',
                    borderColor: n.read ? '#e2e8f0' : '#93c5fd',
                  }}
                  onClick={() => {
                    setNotifications((prev) =>
                      prev.map((item) => (item.id === n.id ? { ...item, read: true } : item))
                    );
                    setActiveId(n.conversationId);
                    setInChatView(true);
                    setUnreadByConvId((prev) => ({ ...prev, [n.conversationId]: 0 }));
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#0f2557' }}>
                      {!n.read && (
                        <span
                          style={{
                            display: 'inline-block',
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: '#2563eb',
                            marginRight: 6,
                          }}
                        />
                      )}
                      {n.title}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: '#334155', marginTop: 2 }}>
                      {n.body}
                    </div>
                  </div>
                  <span style={{ fontSize: '0.72rem', color: '#64748b', flexShrink: 0 }}>
                    {n.timestamp}
                  </span>
                </div>
              ))
            )}

            <div className="section-header" style={{ marginTop: '0.5rem' }}>
              <div className="section-title">Urgent Lot Tasks ({totalPendingTasks})</div>
            </div>
            {lotGroups.map((group) => (
              <div
                key={group.lotNumber}
                className="bay-detail-card"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setActiveId(group.conversationId);
                  setInChatView(true);
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.93rem', color: '#0f2557' }}>
                    {group.groupTitle}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                    {group.jobOrderNo} • {group.myTasks.map((t) => t.department).join(', ')}
                  </div>
                </div>
                <span className="pending-pill">{group.pendingCount} pending</span>
              </div>
            ))}
          </section>
        )}

        {activeTab === 'settings' && (
          <section className="glass-card">
            <div className="section-title" style={{ marginBottom: '0.5rem' }}>
              Account &amp; App Settings
            </div>
            <p style={{ fontSize: '0.88rem', color: '#0f172a', fontWeight: 600 }}>
              {user.fullName} ({user.empId})
            </p>
            <p style={{ fontSize: '0.82rem', color: '#64748b', marginBottom: '0.75rem' }}>
              @{user.username} • {user.department} • {user.shift} Shift • {user.position}
            </p>
            <p style={{ fontSize: '0.82rem', color: '#64748b', lineHeight: 1.5 }}>
              Mobile-ready PWA for Android &amp; iOS. Add this page to your phone&apos;s Home Screen
              for full-screen app mode.
            </p>
            <button
              type="button"
              className="test-sound-btn"
              onClick={() => {
                unlockAudio();
                playGroupNotificationSound();
              }}
            >
              Test Group Notification Sound
            </button>
            <button
              type="button"
              className="test-sound-btn"
              style={{ marginTop: '0.5rem' }}
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                setSoundEnabledState(next);
                if (next) {
                  unlockAudio();
                  playGroupNotificationSound();
                }
              }}
            >
              {soundEnabled ? 'Notification Sound: ON (Tap to Mute)' : 'Notification Sound: MUTED (Tap to Enable)'}
            </button>
            <button
              type="button"
              className="test-sound-btn"
              style={{ marginTop: '0.5rem' }}
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            >
              {theme === 'dark' ? 'Theme: Dark Mode (Switch to Light)' : 'Theme: Light Mode (Switch to Dark)'}
            </button>
            <button
              type="button"
              className="test-sound-btn"
              style={{ marginTop: '0.5rem' }}
              onClick={() => {
                void requestNotificationPermission().then(async (perm) => {
                  setNotifStatus(perm);
                  if (perm === 'granted' && user) {
                    const res = await initWebFcmAndRegister(user.id, undefined, true);
                    setFcmStatusText(
                      res.ok ? 'Device Registered' : res.reason || 'Registration failed'
                    );
                  }
                });
              }}
            >
              {notifStatus === 'granted'
                ? `Push Notifications: ${fcmStatusText || 'Checking...'}`
                : notifStatus === 'unsupported'
                  ? 'Push Notifications Unsupported'
                  : 'Enable Real-Time Push Notifications'}
            </button>
            <button type="button" className="logout-btn" onClick={handleLogout}>
              Sign Out
            </button>
          </section>
        )}
      </div>

      {newGroupToast && (
        <div
          className="group-toast"
          role="status"
          onClick={() => {
            setActiveId(newGroupToast.conversationId);
            setInChatView(true);
            setNewGroupToast(null);
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>
              {newGroupToast.groupTitle}
            </div>
            <div style={{ fontSize: '0.76rem', opacity: 0.85 }}>
              Tap to view Timeline &amp; Job Order
            </div>
          </div>
          <span style={{ fontWeight: 700, fontSize: '0.82rem' }}>Open →</span>
        </div>
      )}

      {/* Floating Bottom Navigation Bar */}
      <div className="bottom-nav-wrap">
        <nav className="bottom-nav" aria-label="Bottom Navigation">
          <button
            type="button"
            className={`nav-tab ${activeTab === 'chats' ? 'active' : ''}`}
            onClick={() => setActiveTab('chats')}
          >
            <span className="nav-tab-icon">
              <IconMessage size={19} />
            </span>
            <span>Chats</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'bays' ? 'active' : ''}`}
            onClick={() => setActiveTab('bays')}
          >
            <span className="nav-tab-icon">
              <IconLayers size={19} />
            </span>
            <span>Lots</span>
          </button>
          <button
            type="button"
            className="center-ai-fab"
            aria-label="New Lot Chat"
            onClick={() => void openChatWithPrompt()}
          >
            <IconMessage size={22} />
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'alerts' ? 'active' : ''}`}
            onClick={() => setActiveTab('alerts')}
          >
            <span className="nav-tab-icon">
              <IconBell size={19} />
            </span>
            <span>Alerts</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <span className="nav-tab-icon">
              <IconSettings size={19} />
            </span>
            <span>Settings</span>
          </button>
        </nav>
      </div>
      </aside>
      {activeCall && (
        <CallModal
          call={activeCall}
          latestSignal={latestCallSignal}
          onClose={() => {
            setActiveCall(null);
            setLatestCallSignal(null);
          }}
        />
      )}
      {activeDirectCall && (
        <DirectCallModal
          call={activeDirectCall}
          socket={callSocket}
          onClose={() => setActiveDirectCall(null)}
        />
      )}
    </div>
  );
}

export default App;
