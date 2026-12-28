import { useEffect, useState } from 'react';
import {
  fetchCallHistory,
  fetchCallUsers,
  type CallHistoryItem,
  type DirectoryUser,
} from '../api/client';
import { IconPhone, IconVideo } from './Icons';

interface CallHistoryPanelProps {
  onStartDirectCall: (user: DirectoryUser, callType: 'audio' | 'video') => void;
}

function formatDuration(sec: number): string {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function CallHistoryPanel({ onStartDirectCall }: CallHistoryPanelProps) {
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [history, setHistory] = useState<CallHistoryItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [uRes, hRes] = await Promise.all([fetchCallUsers(), fetchCallHistory()]);
      setUsers(uRes.users);
      setHistory(hRes.history);
    } catch {
      // Ignore transient errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.department.toLowerCase().includes(q) ||
      u.username.toLowerCase().includes(q)
    );
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
      <div className="glass-card">
        <div className="section-header">
          <div className="section-title">1-to-1 Voice &amp; Video Call ({users.length})</div>
          <button type="button" className="section-link" onClick={() => void loadAll()}>
            Refresh
          </button>
        </div>

        <div className="home-search-wrap">
          <input
            type="search"
            className="home-search-input"
            placeholder="Search colleague name or department..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {loading && users.length === 0 ? (
          <div style={{ fontSize: '0.82rem', color: '#64748b' }}>Loading contacts...</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', maxHeight: 230, overflowY: 'auto' }}>
            {filteredUsers.map((u) => (
              <div key={u.id} className="bay-detail-card" style={{ padding: '0.45rem 0.55rem' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#0f2557', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: u.online ? '#16a34a' : '#cbd5e1',
                        display: 'inline-block',
                        flexShrink: 0,
                      }}
                    />
                    <span>{u.fullName}</span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                    {u.department} • {u.position} {u.online ? '• Online' : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.35rem', flexShrink: 0 }}>
                  <button
                    type="button"
                    className="circle-icon-btn"
                    style={{ width: 34, height: 34, background: '#eff6ff', color: '#10559a', borderColor: '#bfdbfe' }}
                    onClick={() => onStartDirectCall(u, 'audio')}
                    aria-label={`Voice call ${u.fullName}`}
                  >
                    <IconPhone size={15} />
                  </button>
                  <button
                    type="button"
                    className="circle-icon-btn"
                    style={{ width: 34, height: 34, background: '#10559a', color: '#ffffff', borderColor: '#10559a' }}
                    onClick={() => onStartDirectCall(u, 'video')}
                    aria-label={`Video call ${u.fullName}`}
                  >
                    <IconVideo size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="glass-card">
        <div className="section-header">
          <div className="section-title">Recent Call History ({history.length})</div>
        </div>
        {history.length === 0 ? (
          <div style={{ fontSize: '0.82rem', color: '#64748b' }}>No 1-to-1 calls yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.38rem' }}>
            {history.map((h) => {
              const isMissedOrRejected =
                h.status === 'missed' || h.status === 'rejected' || h.status === 'cancelled';
              return (
                <div key={h.id} className="bay-detail-card" style={{ padding: '0.45rem 0.55rem' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.84rem', color: isMissedOrRejected ? '#b91c1c' : '#0f2557' }}>
                      {h.direction === 'outgoing' ? '↗' : '↙'} {h.peerName} ({h.callType === 'video' ? 'Video' : 'Voice'})
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                      {h.status.toUpperCase()}
                      {h.duration > 0 ? ` • ${formatDuration(h.duration)}` : ''} •{' '}
                      {new Date(h.startedAt).toLocaleString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="circle-icon-btn"
                    style={{ width: 32, height: 32, background: '#eff6ff', color: '#10559a', borderColor: '#bfdbfe' }}
                    onClick={() =>
                      onStartDirectCall(
                        {
                          id: h.peerId,
                          empId: '',
                          username: '',
                          fullName: h.peerName,
                          department: h.peerDepartment,
                          shift: '',
                          position: '',
                          role: 'operator',
                          online: false,
                        },
                        h.callType
                      )
                    }
                    aria-label={`Call ${h.peerName} back`}
                  >
                    {h.callType === 'video' ? <IconVideo size={14} /> : <IconPhone size={14} />}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
