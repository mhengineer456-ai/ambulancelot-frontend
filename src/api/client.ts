// Ambulance Lot API client
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';
const TOKEN_KEY = 'ambulance_lot_token';

export interface AuthUser {
  id: number;
  empId: string;
  username: string;
  fullName: string;
  department: string;
  shift: string;
  position: string;
  role: 'admin' | 'operator';
  createdAt: string;
}

export interface HealthResponse {
  status: string;
  service: string;
  timestamp: string;
  database: {
    connected: boolean;
    time: string;
  };
}

export interface Conversation {
  id: number;
  title: string;
  lot_number?: string | null;
  group_type?: 'ai' | 'lot_group';
  created_at: string;
  updated_at: string;
  last_message?: string | null;
}

export interface ChatMessageReply {
  id: number;
  sender_name: string;
  content: string;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  users: string[];
  reactedByMe?: boolean;
}

export interface ChatMessage {
  id: number;
  conversation_id: number;
  sender_user_id?: number | null;
  sender_name?: string | null;
  role: 'user' | 'assistant';
  content: string;
  deleted_for_everyone?: number | boolean;
  reply_to_message_id?: number | null;
  replyTo?: ChatMessageReply | null;
  is_pinned?: number | boolean;
  pinned_by?: string | null;
  reactions?: ReactionSummary[];
  created_at: string;
}

export interface SeenByUser {
  userId: number;
  fullName: string;
  lastReadMessageId: number;
  seenAt?: string;
}

export interface PendingChallanItem {
  lotNumber: string;
  groupTitle: string;
  conversationId: number | null;
  number: string;
  department: string;
  stageLabel: string;
  date: string;
  by: string;
  totalQty: number;
}

export interface UnreturnedRgpItem {
  lotNumber: string;
  groupTitle: string;
  conversationId: number | null;
  rgpNo: string;
  rgpType: string;
  vendor: string;
  status: string;
  date: string;
  expectedReturnDate: string;
  daysOverdue: number;
  itemCount: number;
}

export interface DailySummaryResponse {
  date: string;
  totalLots: number;
  urgentLots: number;
  delayedLots: number;
  cuttingDoneLots: number;
  stitchingDoneLots: number;
  dispatchedLots?: number;
  pendingGatePos: number;
  unreturnedRgps: number;
  openChallans: number;
  byBrand?: Array<{ brand: string; count: number }>;
  bottleneckStages?: Array<{ stage: string; pending: number; delayed: number }>;
}

export interface AmbulanceUnit {
  id: number;
  unit_code: string;
  bay_code: string;
  unit_type: 'ALS' | 'BLS' | 'ICU';
  status: 'available' | 'dispatched' | 'maintenance' | 'returning';
  location_note: string;
  updated_at: string;
}

export interface TimelineTask {
  timelineId: number;
  department: string;
  responsiblePerson: string;
  status: string;
  startDate: string;
  targetDate: string;
  days: string;
  notes: string;
}

export interface TimelineStageStatus {
  department: string;
  responsiblePerson: string;
  status: string;
  startLabel: string;
  targetLabel: string;
  days: string;
  period: string;
  isMine: boolean;
  timelineState: 'done_on_time' | 'done_late' | 'overdue' | 'on_track' | 'not_defined';
  note: string;
}

export interface TimelineSummary {
  overallStatus: 'inside_timeline' | 'delayed' | 'on_track' | 'not_defined';
  headline: string;
  myStage: TimelineStageStatus | null;
  stages: TimelineStageStatus[];
}

export interface TimelineGroup {
  lotNumber: string;
  groupTitle: string;
  conversationId: number;
  isNew?: boolean;
  hasUpdate?: boolean;
  cuttingDone?: boolean;
  hasNewCutting?: boolean;
  hasNewPo?: boolean;
  timelineSummary?: TimelineSummary;
  jobOrderNo: string;
  partyName: string;
  brand: string;
  fabric?: string;
  garmentType: string;
  lotType: string;
  imageUrl?: string;
  approvalBy?: string;
  approvalStatus: string;
  groupApprovalStatus?: 'pending_approval' | 'approved';
  primaryFollowUp: string;
  supportFollowUp: string;
  totalPlannedDays?: string;
  remarks?: string;
  jobOrder?: Record<string, unknown> | null;
  accessories?: Array<{
    name?: string;
    qtySpec?: string;
    notes?: string;
    supervisor?: string;
  }>;
  allStages?: Array<{
    department?: string;
    responsiblePerson?: string;
    status?: string;
    startDate?: string;
    targetDate?: string;
    days?: string;
  }>;
  myTasks: TimelineTask[];
  totalTasks: number;
  pendingCount: number;
  unreadCount?: number;
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function apiRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
    ...options,
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const err = new Error(errorBody.message || `Request failed (${response.status})`) as Error & {
      status?: number;
    };
    err.status = response.status;
    throw err;
  }

  return response.json() as Promise<T>;
}

export function loginUser(
  username: string,
  password: string
): Promise<{ token: string; user: AuthUser }> {
  return apiRequest<{ token: string; user: AuthUser }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function signupUser(payload: {
  empId: string;
  username: string;
  password: string;
  fullName: string;
  department: string;
  shift: string;
  position: string;
  secretKey: string;
}): Promise<{ token: string; user: AuthUser }> {
  return apiRequest<{ token: string; user: AuthUser }>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchCurrentUser(): Promise<{ user: AuthUser }> {
  return apiRequest<{ user: AuthUser }>('/auth/me');
}

export function fetchHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/health');
}

export function fetchConversations(): Promise<{ conversations: Conversation[] }> {
  return apiRequest<{ conversations: Conversation[] }>('/conversations');
}

export function createConversation(title?: string): Promise<{ conversation: Conversation }> {
  return apiRequest<{ conversation: Conversation }>('/conversations', {
    method: 'POST',
    body: JSON.stringify(title ? { title } : {}),
  });
}

export function fetchConversationMessages(
  conversationId: number,
  options?: { limit?: number; beforeId?: number }
): Promise<{
  conversation: Conversation;
  messages: ChatMessage[];
  seenBy?: SeenByUser[];
  hasMore?: boolean;
  oldestMessageId?: number | null;
}> {
  const params = new URLSearchParams();
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.beforeId) params.set('beforeId', String(options.beforeId));
  const qs = params.toString();
  return apiRequest<{
    conversation: Conversation;
    messages: ChatMessage[];
    seenBy?: SeenByUser[];
    hasMore?: boolean;
    oldestMessageId?: number | null;
  }>(`/conversations/${conversationId}${qs ? `?${qs}` : ''}`);
}

export function deleteConversation(conversationId: number): Promise<{ deleted: boolean; id: number }> {
  return apiRequest<{ deleted: boolean; id: number }>(`/conversations/${conversationId}`, {
    method: 'DELETE',
  });
}

export function clearChatMessages(
  conversationId: number
): Promise<{ cleared: boolean; messages: ChatMessage[] }> {
  return apiRequest<{ cleared: boolean; messages: ChatMessage[] }>(
    `/conversations/${conversationId}/messages`,
    { method: 'DELETE' }
  );
}

export function deleteSingleMessage(
  conversationId: number,
  messageId: number,
  scope: 'me' | 'everyone'
): Promise<{ deleted: boolean; scope: 'me' | 'everyone'; messageId: number }> {
  return apiRequest<{ deleted: boolean; scope: 'me' | 'everyone'; messageId: number }>(
    `/conversations/${conversationId}/messages/${messageId}?scope=${scope}`,
    { method: 'DELETE' }
  );
}

export function sendChatMessage(
  conversationId: number,
  content: string,
  replyToMessageId?: number | null
): Promise<{
  conversation: Conversation;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage | null;
}> {
  return apiRequest(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify(
      replyToMessageId ? { content, replyToMessageId } : { content }
    ),
  });
}

export function togglePinMessage(
  conversationId: number,
  messageId: number
): Promise<{ message: ChatMessage }> {
  return apiRequest<{ message: ChatMessage }>(
    `/conversations/${conversationId}/messages/${messageId}/pin`,
    { method: 'PATCH' }
  );
}

export function toggleMessageReaction(
  conversationId: number,
  messageId: number,
  emoji: string
): Promise<{ messageId: number; reactions: ReactionSummary[] }> {
  return apiRequest<{ messageId: number; reactions: ReactionSummary[] }>(
    `/conversations/${conversationId}/messages/${messageId}/react`,
    { method: 'POST', body: JSON.stringify({ emoji }) }
  );
}

export function updateLotStageStatus(
  lotNumber: string,
  payload: { department: string; status: 'Completed' | 'Delayed'; delayReason?: string }
): Promise<{ updated: boolean }> {
  return apiRequest<{ updated: boolean }>(
    `/timeline/lot/${encodeURIComponent(lotNumber)}/stage-update`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function fetchPendingTrackers(): Promise<{
  pendingChallans: PendingChallanItem[];
  unreturnedRgps: UnreturnedRgpItem[];
}> {
  return apiRequest('/timeline/pending-trackers');
}

export function fetchDailySummary(): Promise<DailySummaryResponse> {
  return apiRequest('/timeline/daily-summary');
}

export function fetchUnits(): Promise<{ units: AmbulanceUnit[] }> {
  return apiRequest<{ units: AmbulanceUnit[] }>('/units');
}

export function fetchMyTimelineGroups(): Promise<{ groups: TimelineGroup[] }> {
  return apiRequest<{ groups: TimelineGroup[] }>('/timeline/my-groups');
}

export function sendCallSignal(payload: {
  conversationId: number;
  type: 'call-invite' | 'call-accept' | 'call-reject' | 'call-end' | 'webrtc-offer' | 'webrtc-answer' | 'webrtc-ice';
  callType: 'audio' | 'video';
  targetUserId?: number | null;
  groupTitle?: string;
  wasConnected?: boolean;
  durationSec?: number;
  sdp?: RTCSessionDescriptionInit | null;
  candidate?: RTCIceCandidateInit | null;
}): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/calls/signal', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchPendingCalls(): Promise<{
  invites: Array<{
    conversationId: number;
    fromUserId: number;
    fromName: string;
    callType: 'audio' | 'video';
    groupTitle?: string;
  }>;
}> {
  return apiRequest('/calls/pending');
}

export interface DirectoryUser {
  id: number;
  empId: string;
  username: string;
  fullName: string;
  department: string;
  shift: string;
  position: string;
  role: string;
  online: boolean;
}

export interface CallHistoryItem {
  id: string;
  direction: 'incoming' | 'outgoing';
  peerId: number;
  peerName: string;
  peerDepartment: string;
  callType: 'audio' | 'video';
  status: 'ringing' | 'accepted' | 'rejected' | 'ended' | 'missed' | 'cancelled';
  startedAt: string;
  acceptedAt?: string | null;
  endedAt?: string | null;
  duration: number;
  endReason?: string | null;
}

export interface DirectCallSession {
  callId: string;
  callerId: number;
  callerName: string;
  callerDepartment?: string;
  receiverId: number;
  receiverName: string;
  callType: 'audio' | 'video';
  roomName: string;
  status: string;
  livekitEnabled: boolean;
}

export function fetchCallUsers(): Promise<{ users: DirectoryUser[] }> {
  return apiRequest('/calls/users');
}

export function fetchCallHistory(): Promise<{ history: CallHistoryItem[] }> {
  return apiRequest('/calls/history');
}

export function initiateDirectCall(
  receiverId: number,
  callType: 'audio' | 'video',
  conversationId?: number | null
): Promise<{
  call: DirectCallSession;
  livekitEnabled: boolean;
  url: string;
  token: string;
  recipientOnline: boolean;
}> {
  return apiRequest('/calls/initiate', {
    method: 'POST',
    body: JSON.stringify({ receiverId, callType, conversationId }),
  });
}

export function acceptDirectCall(callId: string): Promise<{
  call: { id: string; status: string; callType: 'audio' | 'video'; roomName: string };
  livekitEnabled: boolean;
  url: string;
  token: string;
}> {
  return apiRequest(`/calls/${encodeURIComponent(callId)}/accept`, { method: 'POST' });
}

export function rejectDirectCall(callId: string): Promise<{ ok: boolean; status: string }> {
  return apiRequest(`/calls/${encodeURIComponent(callId)}/reject`, { method: 'POST' });
}

export function endDirectCall(callId: string): Promise<{ ok: boolean; status: string; duration?: number }> {
  return apiRequest(`/calls/${encodeURIComponent(callId)}/end`, { method: 'POST' });
}

export function approveLotGroup(
  lotNumber: string
): Promise<{ approved: boolean; conversationId: number }> {
  return apiRequest<{ approved: boolean; conversationId: number }>(
    `/timeline/lot/${encodeURIComponent(lotNumber)}/approve-group`,
    { method: 'POST' }
  );
}

export function registerUserDevice(payload: {
  platform: 'web' | 'android' | 'ios';
  deviceType: string;
  pushToken?: string;
  voipToken?: string;
}): Promise<{ device: { id: string } }> {
  return apiRequest('/devices/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
