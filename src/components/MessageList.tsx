import { useEffect, useRef, useState } from 'react';
import type { ChatMessage, SeenByUser } from '../api/client';

interface MessageListProps {
  messages: ChatMessage[];
  seenBy?: SeenByUser[];
  typingUsers?: string[];
  isSending: boolean;
  isLoading?: boolean;
  hasMoreMessages?: boolean;
  isLoadingOlder?: boolean;
  onLoadOlderMessages?: () => void;
  isGroupChat?: boolean;
  currentUserId?: number;
  searchQuery?: string;
  activeSearchMessageId?: number | null;
  onQuickPrompt: (prompt: string) => void;
  onPhotoClick?: (url: string) => void;
  onMessageSelect?: (msg: ChatMessage) => void;
  onJumpToMessage?: (messageId: number) => void;
  onToggleReaction?: (messageId: number, emoji: string) => void;
}

const QUICK_PROMPTS = ['My lots', 'Show lot status', 'Help'];

function formatTime(isoString: string): string {
  const normalized = isoString.includes('T') ? isoString : `${isoString.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatReplySnippet(raw: string): string {
  const s = String(raw || '').trim();
  if (s.startsWith('[PHOTO:')) return 'Photo attachment';
  if (s.startsWith('[VIDEO:')) return 'Video attachment';
  if (s.startsWith('[DOC:')) {
    const m = s.match(/^\[DOC:([^:\]]+)/);
    return m ? `Document: ${m[1]}` : 'Document attachment';
  }
  if (s.startsWith('[AUDIO:')) return 'Voice message';
  if (s.startsWith('[CRITICAL]')) return `CRITICAL: ${s.replace(/^\[CRITICAL\]\s*/, '')}`;
  const stripped = s
    .replace(/\[(?:RGP_INFO|PURCHASE_ORDER|ZIP_DORI_ISSUE|CHALLAN_INFO|STITCHING_STATUS|CUTTING_MATRIX|OVERDUE_ALERT|CALL_LOG):[\s\S]*$/g, '')
    .replace(/\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped || 'Message';
}

function getDateKey(isoString: string): string {
  const normalized = isoString.includes('T') ? isoString : `${isoString.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDateLabel(isoString: string): string {
  const normalized = isoString.includes('T') ? isoString : `${isoString.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return 'Today';
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const yest = new Date(now.getTime() - 86400000);
  const yestKey = `${yest.getFullYear()}-${yest.getMonth()}-${yest.getDate()}`;
  const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  if (key === todayKey) return 'Today';
  if (key === yestKey) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function cleanLegacyEmojis(text: string): string {
  return text
    .replace(/[📋📅👉🚨📌👤👥✍️📄🔢🏢🏷️👕🧵⏱️✅📝]/gu, '')
    .replace(/📅\s*- → -/g, 'Not specified')
    .replace(/ {2,}/g, ' ')
    .replace(/^ +/gm, '');
}

function renderLineSegments(text: string) {
  // Highlight *bold*, committed day counts (2 Days), and person names after "— ".
  const emDashIdx = text.indexOf('— ');
  if (emDashIdx !== -1 && /^\d+\.\s/.test(text.trim())) {
    const beforeName = text.slice(0, emDashIdx + 2);
    const personName = text.slice(emDashIdx + 2);
    const isTBD = personName.trim().toUpperCase() === 'TBD';
    return (
      <>
        {renderInlineTokens(beforeName)}
        <span className={isTBD ? undefined : 'name-highlight'}>{personName}</span>
      </>
    );
  }

  return renderInlineTokens(text);
}

function renderInlineTokens(text: string) {
  const parts = text.split(
    /(\*[^*]+\*|\(\d+(?:\.\d+)?\s+Days?\)|\b\d+(?:\.\d+)?\s+Days?\b|@[A-Za-z0-9_.]+(?:\s+(?:Master\s+ji|Master|ji|Sir|Overlock|Feedup|Press|Packing))?)/gi
  );
  return parts.map((part, idx) => {
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <strong key={idx}>{part.slice(1, -1)}</strong>;
    }
    if (/^\(?\d+(?:\.\d+)?\s+Days?\)?$/i.test(part)) {
      return (
        <span key={idx} className="days-highlight">
          {part}
        </span>
      );
    }
    if (part.startsWith('@') && part.length > 1) {
      return (
        <span key={idx} className="mention-tag">
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function TimelineTableView({ text }: { text: string }) {
  const cleaned = cleanLegacyEmojis(text);
  const lines = cleaned.split('\n');

  let title = '';
  const metaRows: Array<{ label: string; value: string }> = [];
  const stages: Array<{
    num: string;
    dept: string;
    person: string;
    isYou: boolean;
    committed: string;
    status: string;
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.includes('DEFINED TIMELINE')) continue;

    if (i === 0) {
      title = raw.replace(/\*/g, '').trim();
      continue;
    }

    const stageMatch = raw.match(/^(\d+)\.\s*\*?([^*—]+)\*?\s*—\s*(.+)$/);
    if (stageMatch) {
      const nextLine = (lines[i + 1] || '').trim();
      let committed = 'Not defined';
      let status = 'Pending';
      if (nextLine.startsWith('Committed Time:')) {
        const [timePart, statusPart] = nextLine.split('|').map((s) => s.trim());
        committed = timePart.replace(/^Committed Time:\s*/i, '').trim();
        if (statusPart) {
          status = statusPart.replace(/^Status:\s*/i, '').trim();
        }
        i++;
      }
      const personRaw = stageMatch[3].replace(/\*/g, '').trim();
      stages.push({
        num: stageMatch[1],
        dept: stageMatch[2].trim(),
        person: personRaw,
        isYou: personRaw.includes('(YOU)'),
        committed,
        status,
      });
      continue;
    }

    const colonIdx = raw.indexOf(':');
    if (colonIdx !== -1) {
      metaRows.push({
        label: raw.slice(0, colonIdx).replace(/\*/g, '').trim(),
        value: raw.slice(colonIdx + 1).replace(/\*/g, '').trim(),
      });
    }
  }

  const getStatusBadgeClass = (s: string) => {
    const lower = s.toLowerCase();
    if (lower.includes('complet')) return 'tl-status completed';
    if (lower.includes('progress')) return 'tl-status progress';
    if (lower.includes('hold')) return 'tl-status hold';
    return 'tl-status pending';
  };

  return (
    <div className="jo-wrap">
      {title && <div className="urgent-top-line">{title}</div>}

      {metaRows.length > 0 && (
        <table className="jo-table">
          <tbody>
            {metaRows.map((m) => (
              <tr key={m.label}>
                <th>{m.label}</th>
                <td>{renderInlineTokens(m.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {stages.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading">Defined Timeline &amp; Committed Periods</div>
          <table className="jo-table tl-table">
            <thead>
              <tr>
                <th>Stage &amp; Person</th>
                <th>Committed Time</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {stages.map((s) => (
                <tr key={s.num} className={s.isYou ? 'tl-row-you' : undefined}>
                  <td>
                    <div className="tl-dept">
                      {s.num}. {s.dept}
                    </div>
                    {s.person.toUpperCase() === 'TBD' ? (
                      <span className="tl-tbd">TBD</span>
                    ) : (
                      <span className="name-highlight">{s.person}</span>
                    )}
                  </td>
                  <td>{renderInlineTokens(s.committed)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span className={getStatusBadgeClass(s.status)}>{s.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface StitchingStatusPayload {
  lotNumber: string;
  dateOfIssue: string;
  supervisor: string;
  wipStatus: string;
  completedStatus: string;
  cuttingQty: number;
  stitchingIssueQty: number;
  directStitching: string;
  manpower: number;
}

function StitchingStatusTableView({ text }: { text: string }) {
  const match = text.match(/\[STITCHING_STATUS:(\{[\s\S]*\})\]/);
  if (!match) {
    return <div>{renderFormattedText(text)}</div>;
  }

  let data: StitchingStatusPayload;
  try {
    data = JSON.parse(match[1]) as StitchingStatusPayload;
  } catch {
    return <div>{renderFormattedText(text)}</div>;
  }

  const isCompleted = Boolean(data.completedStatus);
  const badgeText = isCompleted
    ? 'Stitching Completed'
    : data.wipStatus
      ? 'In WIP'
      : 'Issued to Stitching';

  return (
    <div className="jo-wrap">
      <div className={`po-banner ${isCompleted ? 'received' : ''}`}>
        <span>STITCHING &amp; WIP — LOT {data.lotNumber}</span>
        <span className="po-status-pill">{badgeText}</span>
      </div>

      <table className="jo-table">
        <tbody>
          {data.dateOfIssue && (
            <tr>
              <th>Date of Issue</th>
              <td>{data.dateOfIssue}</td>
            </tr>
          )}
          {data.supervisor && (
            <tr>
              <th>Stitching Supervisor</th>
              <td>
                <span className="name-highlight">{data.supervisor}</span>
              </td>
            </tr>
          )}
          {data.wipStatus && (
            <tr>
              <th>WIP Status</th>
              <td style={{ fontWeight: 700, color: '#1d4ed8' }}>{data.wipStatus}</td>
            </tr>
          )}
          {data.completedStatus && (
            <tr className="po-scan-row">
              <th>Completed Status</th>
              <td style={{ fontWeight: 700 }}>{data.completedStatus}</td>
            </tr>
          )}
          {data.cuttingQty > 0 && (
            <tr>
              <th>Cutting Qty</th>
              <td>{data.cuttingQty} Pcs</td>
            </tr>
          )}
          {data.stitchingIssueQty > 0 && (
            <tr>
              <th>Stitching Issue Qty</th>
              <td>{data.stitchingIssueQty} Pcs</td>
            </tr>
          )}
          {data.manpower > 0 && (
            <tr>
              <th>Manpower</th>
              <td>{data.manpower}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

interface PurchaseOrderPayload {
  lotNumber: string;
  poNumber: string;
  vendorName: string;
  date: string;
  deliveryDate: string;
  status: string;
  cancellationReason?: string;
  preparedBy?: string;
  approvedBy?: string;
  remarks?: string;
  gateScanned?: string;
  gateScannedAt?: string;
  materialScanned?: string;
  materialScannedAt?: string;
  storeScanned?: string;
  storeScannedAt?: string;
  supervisorScan?: string;
  supervisorScanAt?: string;
  scannerStage?: string;
  scannerNote?: string;
  items: Array<{
    department: string;
    name: string;
    qty: string | number;
    unit: string;
    photoUrl?: string;
  }>;
}

function formatScanDate(isoStr?: string): string {
  if (!isoStr) return '';
  const trimmed = isoStr.trim();
  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed) && !trimmed.includes('T')
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return trimmed;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function parseScannerSummary(note?: string): {
  summary: string;
  qtyText: string;
  extraNotes: string[];
} {
  if (!note) return { summary: '', qtyText: '', extraNotes: [] };
  const parts = note
    .split('|')
    .map((p) => p.replace(/\[[^\]]+\]/g, '').trim())
    .filter(Boolean);

  let summary = '';
  let qty = '';
  let expected = '';
  const extraNotes: string[] = [];

  for (const part of parts) {
    if (/^Qty:/i.test(part)) {
      qty = part.replace(/^Qty:\s*/i, '').trim();
    } else if (/^Expected PO:/i.test(part)) {
      expected = part.replace(/^Expected PO:\s*/i, '').trim();
    } else if (/^(Scanned At|Officer|Store Desk|Supervisor|Material Desk):/i.test(part)) {
      // Already shown cleanly in the dedicated scan rows above
      continue;
    } else if (!summary) {
      summary = part;
    } else if (part.toLowerCase() !== summary.toLowerCase()) {
      extraNotes.push(part);
    }
  }

  const qtyText =
    qty && expected
      ? `${qty} (Ordered: ${expected})`
      : qty || (expected ? `Ordered: ${expected}` : '');

  return { summary, qtyText, extraNotes };
}

function PurchaseOrderTableView({
  text,
  onPhotoClick,
}: {
  text: string;
  onPhotoClick?: (url: string) => void;
}) {
  const match = text.match(/\[PURCHASE_ORDER:(\{[\s\S]*\})\]/);
  if (!match) {
    return <div>{renderFormattedText(text)}</div>;
  }

  let data: PurchaseOrderPayload;
  try {
    data = JSON.parse(match[1]) as PurchaseOrderPayload;
  } catch {
    return <div>{renderFormattedText(text)}</div>;
  }

  const statusLower = (data.status || '').toLowerCase();
  const isCancelled = statusLower.includes('cancel');
  const isReceived =
    !isCancelled &&
    (Boolean(data.materialScanned || data.storeScanned || data.gateScanned) ||
      statusLower.includes('complete') ||
      statusLower.includes('received'));

  return (
    <div className="jo-wrap">
      <div className={`po-banner ${isCancelled ? 'cancelled' : isReceived ? 'received' : ''}`}>
        <span>
          {data.poNumber} • LOT {data.lotNumber}
        </span>
        <span className="po-status-pill">{data.status}</span>
      </div>

      <table className="jo-table">
        <tbody>
          <tr>
            <th>Vendor</th>
            <td>{data.vendorName}</td>
          </tr>
          {data.date && (
            <tr>
              <th>Order Date</th>
              <td>{data.date}</td>
            </tr>
          )}
          {data.deliveryDate && (
            <tr>
              <th>Delivery Date</th>
              <td>{data.deliveryDate}</td>
            </tr>
          )}
          {(data.preparedBy || data.approvedBy) && (
            <tr>
              <th>Prepared / Approved</th>
              <td>{[data.preparedBy, data.approvedBy].filter(Boolean).join(' / ')}</td>
            </tr>
          )}
          {data.remarks && (
            <tr className="jo-remarks-row">
              <th>Remarks</th>
              <td>{data.remarks}</td>
            </tr>
          )}
          {data.cancellationReason && (
            <tr className="jo-remarks-row">
              <th>Cancelled Reason</th>
              <td>{data.cancellationReason}</td>
            </tr>
          )}
        </tbody>
      </table>

      {data.items.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading">Ordered Materials</div>
          <table className="jo-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Dept</th>
                <th className="cm-num">Qty</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((it, idx) => (
                <tr key={idx}>
                  <td style={{ fontWeight: 600 }}>
                    <div className="po-item-cell">
                      {it.photoUrl && (
                        <button
                          type="button"
                          className="po-item-thumb-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPhotoClick?.(it.photoUrl!);
                          }}
                          title="Tap to view order image"
                        >
                          <img src={it.photoUrl} alt={it.name || 'PO Item'} className="po-item-thumb" referrerPolicy="no-referrer" />
                        </button>
                      )}
                      <span>{it.name}</span>
                    </div>
                  </td>
                  <td>{it.department || '-'}</td>
                  <td className="cm-num" style={{ fontWeight: 700, color: '#1e3a8a' }}>
                    {it.qty} {it.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(data.gateScanned ||
        data.materialScanned ||
        data.storeScanned ||
        data.supervisorScan ||
        data.scannerNote) && (() => {
        const parsedNote = parseScannerSummary(data.scannerNote);
        return (
          <div className="jo-subblock">
            <div className="jo-subheading">Material Receiving Status</div>
            <table className="jo-table">
              <tbody>
                {data.gateScanned && (
                  <tr className="po-scan-row">
                    <th>Gate Entry</th>
                    <td>
                      <strong>{data.gateScanned}</strong>
                      {data.gateScannedAt ? ` • ${formatScanDate(data.gateScannedAt)}` : ''}
                    </td>
                  </tr>
                )}
                {data.storeScanned && (
                  <tr className="po-scan-row">
                    <th>Store Received</th>
                    <td>
                      <strong>{data.storeScanned}</strong>
                      {data.storeScannedAt ? ` • ${formatScanDate(data.storeScannedAt)}` : ''}
                    </td>
                  </tr>
                )}
                {data.materialScanned && (
                  <tr className="po-scan-row">
                    <th>Material Dept</th>
                    <td>
                      <strong>{data.materialScanned}</strong>
                      {data.materialScannedAt ? ` • ${formatScanDate(data.materialScannedAt)}` : ''}
                    </td>
                  </tr>
                )}
                {data.supervisorScan && (
                  <tr className="po-scan-row">
                    <th>Supervisor</th>
                    <td>
                      <strong>{data.supervisorScan}</strong>
                      {data.supervisorScanAt ? ` • ${formatScanDate(data.supervisorScanAt)}` : ''}
                    </td>
                  </tr>
                )}
                {parsedNote.summary && (
                  <tr className="po-scan-row">
                    <th>Latest Update</th>
                    <td style={{ fontWeight: 600 }}>{parsedNote.summary}</td>
                  </tr>
                )}
                {parsedNote.qtyText && (
                  <tr className="po-scan-row">
                    <th>Qty Received</th>
                    <td>{parsedNote.qtyText}</td>
                  </tr>
                )}
                {parsedNote.extraNotes.length > 0 && (
                  <tr className="po-scan-row">
                    <th>Note</th>
                    <td>{parsedNote.extraNotes.join(' • ')}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      })()}
    </div>
  );
}

interface ZipDoriIssuePayload {
  lotNumber: string;
  slipNo: string;
  poType: string;
  poNumber: string;
  receiverName: string;
  department: string;
  issuedBy: string;
  issueDate: string;
  piecesIssued: number;
  totalPoPieces: number;
  placementsSummary: string;
  garmentType: string;
  style: string;
  fabric: string;
  supplierName: string;
  remarks: string;
}

function ZipDoriIssueView({ text }: { text: string }) {
  const match = text.match(/\[ZIP_DORI_ISSUE:(\{[\s\S]*\})\]/);
  if (!match) {
    return <div>{renderFormattedText(text)}</div>;
  }

  let data: ZipDoriIssuePayload;
  try {
    data = JSON.parse(match[1]) as ZipDoriIssuePayload;
  } catch {
    return <div>{renderFormattedText(text)}</div>;
  }

  const receiverRaw = (data.receiverName || 'Not specified').trim();
  const receiverDisplay = receiverRaw.replace(/\b\w/g, (ch) => ch.toUpperCase());
  const receiverInitials = receiverRaw
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'ZD';

  return (
    <div className="jo-wrap">
      <div className="po-banner received">
        <span>
          {data.slipNo} • LOT {data.lotNumber}
        </span>
        <span className="po-status-pill">{data.poType || 'ZIP'} ISSUED</span>
      </div>

      <div className="zd-receiver-card">
        <div className="zd-receiver-left">
          <div className="zd-receiver-avatar">{receiverInitials}</div>
          <div className="zd-receiver-info">
            <span className="zd-receiver-label">Issued To</span>
            <span className="zd-receiver-name">{receiverDisplay}</span>
          </div>
        </div>
        {data.department && <span className="zd-receiver-dept">{data.department}</span>}
      </div>

      <table className="jo-table">
        <tbody>
          {data.poNumber && (
            <tr>
              <th>PO Number</th>
              <td>{data.poNumber}</td>
            </tr>
          )}
          <tr>
            <th>Pieces Issued</th>
            <td style={{ fontWeight: 700, color: '#1e3a8a' }}>
              {data.piecesIssued} PCS
              {data.totalPoPieces > 0 ? ` (of ${data.totalPoPieces} PCS)` : ''}
            </td>
          </tr>
          {data.placementsSummary && (
            <tr>
              <th>Placements</th>
              <td>{data.placementsSummary}</td>
            </tr>
          )}
          {data.issuedBy && (
            <tr>
              <th>Issued By</th>
              <td>{data.issuedBy}</td>
            </tr>
          )}
          {data.issueDate && (
            <tr>
              <th>Issue Date</th>
              <td>{data.issueDate}</td>
            </tr>
          )}
          {data.remarks && (
            <tr className="jo-remarks-row">
              <th>Remarks</th>
              <td>{data.remarks}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

interface ChallanInfoPayload {
  lotNumber: string;
  number: string;
  department: string;
  stageLabel: string;
  date: string;
  by: string;
  completeLot: boolean;
  totalQty: number;
  items: Array<{ shade: string; qty: number }>;
}

function ChallanInfoView({ text }: { text: string }) {
  const match = text.match(/\[CHALLAN_INFO:(\{[\s\S]*\})\]/);
  if (!match) {
    return <div>{renderFormattedText(text)}</div>;
  }

  let data: ChallanInfoPayload;
  try {
    data = JSON.parse(match[1]) as ChallanInfoPayload;
  } catch {
    return <div>{renderFormattedText(text)}</div>;
  }

  return (
    <div className="jo-wrap">
      <div className="po-banner received">
        <span>
          {data.number} • LOT {data.lotNumber}
        </span>
        <span className="po-status-pill">{(data.department || 'JOB WORK').toUpperCase()}</span>
      </div>

      <div className="zd-receiver-card">
        <div className="zd-receiver-left">
          <div className="zd-receiver-avatar">
            {(data.department || 'CH').slice(0, 2).toUpperCase()}
          </div>
          <div className="zd-receiver-info">
            <span className="zd-receiver-label">{data.department} Challan</span>
            <span className="zd-receiver-name">{data.stageLabel}</span>
          </div>
        </div>
        <span className="zd-receiver-dept">
          {data.completeLot ? 'Complete Lot' : 'Partial / In Process'}
        </span>
      </div>

      <table className="jo-table">
        <tbody>
          {data.by && (
            <tr>
              <th>Issued By</th>
              <td style={{ fontWeight: 700, color: '#0f2557' }}>{data.by}</td>
            </tr>
          )}
          {data.date && (
            <tr>
              <th>Challan Date</th>
              <td>{data.date}</td>
            </tr>
          )}
          <tr>
            <th>Total Qty</th>
            <td style={{ fontWeight: 700, color: '#1e3a8a' }}>{data.totalQty} PCS</td>
          </tr>
        </tbody>
      </table>

      {data.items && data.items.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading">Shade-wise Challan Qty</div>
          <table className="jo-table">
            <thead>
              <tr>
                <th>Shade / Color</th>
                <th className="cm-num">Qty</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((it, idx) => (
                <tr key={idx}>
                  <td style={{ fontWeight: 600 }}>{it.shade}</td>
                  <td className="cm-num" style={{ fontWeight: 700, color: '#1e3a8a' }}>
                    {it.qty} PCS
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface CuttingMatrixPayload {
  lotNumber: string;
  cuttingTable: string;
  fabric: string;
  style: string;
  garmentType: string;
  totalPcs: number;
  sizes: string[];
  timelineAnalysis?: {
    status: 'early' | 'on_time' | 'late' | 'unknown';
    savedLabel: string;
    targetLabel: string;
    message: string;
  };
  rows: Array<{
    color: string;
    cuttingTable: string;
    sizes: Record<string, number>;
    totalPcs: number;
  }>;
}

function CuttingMatrixTableView({ text }: { text: string }) {
  const match = text.match(/\[CUTTING_MATRIX:(\{[\s\S]*\})\]/);
  if (!match) {
    return <div>{renderFormattedText(text)}</div>;
  }

  let data: CuttingMatrixPayload;
  try {
    data = JSON.parse(match[1]) as CuttingMatrixPayload;
  } catch {
    return <div>{renderFormattedText(text)}</div>;
  }

  const sizeTotals: Record<string, number> = {};
  for (const sz of data.sizes) {
    sizeTotals[sz] = data.rows.reduce((sum, r) => sum + (Number(r.sizes?.[sz]) || 0), 0);
  }

  return (
    <div className="jo-wrap">
      <div className="cm-banner">
        <span>CUTTING COMPLETED — LOT {data.lotNumber}</span>
        <span className="cm-total-pill">{data.totalPcs} Pcs</span>
      </div>

      <table className="jo-table">
        <tbody>
          {data.cuttingTable && (
            <tr>
              <th>Cutting Table</th>
              <td>{data.cuttingTable}</td>
            </tr>
          )}
          {data.fabric && (
            <tr>
              <th>Fabric</th>
              <td>{data.fabric}</td>
            </tr>
          )}
          {data.style && (
            <tr>
              <th>Style</th>
              <td>{data.style}</td>
            </tr>
          )}
          {data.garmentType && (
            <tr>
              <th>Garment</th>
              <td>{data.garmentType}</td>
            </tr>
          )}
        </tbody>
      </table>

      {data.rows.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading">Cutting Size Ratio Matrix</div>
          <div className="cm-scroll-x">
            <table className="jo-table cm-table">
              <thead>
                <tr>
                  <th>Color</th>
                  {data.sizes.map((sz) => (
                    <th key={sz} className="cm-num">
                      {sz}
                    </th>
                  ))}
                  <th className="cm-num">Total</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, idx) => (
                  <tr key={idx}>
                    <td style={{ fontWeight: 600 }}>{r.color}</td>
                    {data.sizes.map((sz) => (
                      <td key={sz} className="cm-num">
                        {r.sizes?.[sz] ?? 0}
                      </td>
                    ))}
                    <td className="cm-num" style={{ fontWeight: 700, color: '#1e3a8a' }}>
                      {r.totalPcs}
                    </td>
                  </tr>
                ))}
                <tr className="cm-total-row">
                  <th>Total</th>
                  {data.sizes.map((sz) => (
                    <th key={sz} className="cm-num">
                      {sizeTotals[sz]}
                    </th>
                  ))}
                  <th className="cm-num">{data.totalPcs}</th>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data.timelineAnalysis && (
        <div className={`cm-analysis-box ${data.timelineAnalysis.status}`}>
          <div className="cm-analysis-title">
            {data.timelineAnalysis.status === 'late'
              ? 'Timeline Delay Alert'
              : data.timelineAnalysis.status === 'early' || data.timelineAnalysis.status === 'on_time'
                ? 'On-Time Cutting Status'
                : 'Cutting Completion Note'}
          </div>
          <div className="cm-analysis-text">{data.timelineAnalysis.message}</div>
        </div>
      )}
    </div>
  );
}

function JobOrderTableView({
  text,
  onPhotoClick,
}: {
  text: string;
  onPhotoClick?: (url: string) => void;
}) {
  const cleaned = cleanLegacyEmojis(text);
  const lines = cleaned.split('\n');

  let photoUrl = '';
  let heading = 'JOB ORDER';
  const rows: Array<{ label: string; value: string }> = [];
  const accessories: string[] = [];
  const assigned: string[] = [];
  let section: 'details' | 'accessories' | 'assigned' = 'details';

  for (const rawLine of lines) {
    const trimmed = rawLine.replace(/\*/g, '').trim();
    if (!trimmed) continue;

    const photoMatch = trimmed.match(/^\[PHOTO:(https?:\/\/[^\]]+)\]$/);
    if (photoMatch) {
      photoUrl = photoMatch[1];
      continue;
    }
    if (trimmed.startsWith('JOB ORDER:')) {
      heading = trimmed;
      continue;
    }
    if (trimmed === 'Accessories:') {
      section = 'accessories';
      continue;
    }
    if (trimmed.startsWith('Your Assigned Department')) {
      section = 'assigned';
      continue;
    }

    if (section === 'accessories' && trimmed.startsWith('•')) {
      accessories.push(trimmed.replace(/^•\s*/, ''));
      continue;
    }
    if (section === 'assigned' && trimmed.startsWith('•')) {
      assigned.push(trimmed.replace(/^•\s*/, ''));
      continue;
    }

    const colonIdx = rawLine.indexOf(':');
    if (colonIdx !== -1) {
      const label = rawLine.slice(0, colonIdx).replace(/\*/g, '').trim();
      const value = rawLine.slice(colonIdx + 1).trim();
      if (label === 'Remarks') {
        rows.push({ label, value });
      } else if (section === 'details') {
        rows.push({ label, value });
      }
    }
  }

  return (
    <div className="jo-wrap">
      {photoUrl && (
        <button
          type="button"
          className="chat-photo-link"
          style={{ width: '100%', padding: 0, cursor: 'pointer', background: 'transparent' }}
          onClick={() => onPhotoClick?.(photoUrl)}
          aria-label="Open Job Order Photo"
        >
          <img src={photoUrl} alt="Job Order" className="chat-photo-img" loading="lazy" referrerPolicy="no-referrer" />
        </button>
      )}

      <div className="jo-heading">{heading}</div>

      <table className="jo-table">
        <tbody>
          {rows.map((r) => {
            const isPriorityUrgent =
              r.label === 'Priority' && r.value.toUpperCase().includes('URGENT');
            const isRemarks = r.label === 'Remarks';
            return (
              <tr key={r.label} className={isRemarks ? 'jo-remarks-row' : undefined}>
                <th>{r.label}</th>
                <td className={isPriorityUrgent ? 'jo-urgent-val' : undefined}>
                  {renderInlineTokens(r.value)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {accessories.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading">Accessories</div>
          <table className="jo-table">
            <thead>
              <tr>
                <th>Item &amp; Spec</th>
                <th>Supervisor</th>
              </tr>
            </thead>
            <tbody>
              {accessories.map((acc, idx) => {
                const [itemPart, supPart] = acc.split('—').map((s) => s.trim());
                return (
                  <tr key={idx}>
                    <td>{renderInlineTokens(itemPart || acc)}</td>
                    <td style={{ width: '32%', fontWeight: 600, color: '#1e3a8a' }}>
                      {supPart || '-'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {assigned.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading">Your Assigned Department</div>
          <table className="jo-table">
            <tbody>
              {assigned.map((item, idx) => (
                <tr key={idx}>
                  <td colSpan={2}>{renderInlineTokens(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface RgpInfoPayload {
  lotNumber: string;
  rgpNo: string;
  date: string;
  vendor: string;
  rgpType: string;
  department: string;
  purpose: string;
  expectedReturnDate: string;
  vehicleNo: string;
  preparedBy: string;
  authorizedBy: string;
  remarks: string;
  status: string;
  cancellationReason: string;
  supervisor: string;
  materialOutScanned: string;
  materialOutScannedAt: string;
  materialReturnScanned: string;
  materialReturnScannedAt: string;
  gateEntryScanned: string;
  gateEntryScannedAt: string;
  entries: Array<{
    itemDesc: string;
    qty1: number;
    qty2: number;
    uom: string;
    department: string;
    purpose: string;
  }>;
}

function RgpInfoView({ text }: { text: string }) {
  const match = text.match(/\[RGP_INFO:(\{[\s\S]*\})\]/);
  if (!match) {
    return <div>{renderFormattedText(text)}</div>;
  }

  let data: RgpInfoPayload;
  try {
    data = JSON.parse(match[1]) as RgpInfoPayload;
  } catch {
    return <div>{renderFormattedText(text)}</div>;
  }

  const statusLower = (data.status || '').toLowerCase();
  const isCancelled = statusLower.includes('cancel');
  const isReturned =
    !isCancelled &&
    (statusLower.includes('return') ||
      statusLower.includes('complete') ||
      Boolean(data.materialReturnScanned));

  return (
    <div className="jo-wrap">
      <div className={`po-banner ${isCancelled ? 'cancelled' : isReturned ? 'received' : ''}`}>
        <span>
          {data.rgpNo} • LOT {data.lotNumber}
        </span>
        <span className="po-status-pill">{data.status || 'Dispatched'}</span>
      </div>

      <div className="zd-receiver-card">
        <div className="zd-receiver-left">
          <div className="zd-receiver-avatar">
            {(data.vendor || data.rgpType || 'RG').slice(0, 2).toUpperCase()}
          </div>
          <div className="zd-receiver-info">
            <span className="zd-receiver-label">{data.rgpType || 'RGP'} • Vendor / Party</span>
            <span className="zd-receiver-name">
              {(data.vendor || 'Not specified').replace(/\b\w/g, (c) => c.toUpperCase())}
            </span>
          </div>
        </div>
        {(data.department || data.purpose) && (
          <span className="zd-receiver-dept">{data.purpose || data.department}</span>
        )}
      </div>

      <table className="jo-table">
        <tbody>
          {data.date && (
            <tr>
              <th>RGP Date</th>
              <td>{data.date}</td>
            </tr>
          )}
          {(data.preparedBy || data.authorizedBy) && (
            <tr>
              <th>Prepared / Auth</th>
              <td>{[data.preparedBy, data.authorizedBy].filter(Boolean).join(' / ')}</td>
            </tr>
          )}
          {data.supervisor && (
            <tr>
              <th>Supervisor</th>
              <td>{data.supervisor}</td>
            </tr>
          )}
          {data.vehicleNo && (
            <tr>
              <th>Vehicle No</th>
              <td>{data.vehicleNo}</td>
            </tr>
          )}
          {data.cancellationReason && (
            <tr className="jo-remarks-row">
              <th>Cancelled Reason</th>
              <td>{data.cancellationReason}</td>
            </tr>
          )}
          {data.remarks && (
            <tr className="jo-remarks-row">
              <th>Remarks</th>
              <td>{data.remarks}</td>
            </tr>
          )}
          {data.cancellationReason && (
            <tr className="jo-remarks-row">
              <th>Cancelled Reason</th>
              <td>{data.cancellationReason}</td>
            </tr>
          )}
        </tbody>
      </table>

      {data.entries && data.entries.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading">RGP Items (Lot {data.lotNumber})</div>
          <table className="jo-table">
            <thead>
              <tr>
                <th>Item</th>
                <th className="cm-num">Qty</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((it, idx) => (
                <tr key={idx}>
                  <td style={{ fontWeight: 600 }}>{it.itemDesc}</td>
                  <td className="cm-num" style={{ fontWeight: 700, color: '#1e3a8a' }}>
                    {it.qty1} {it.uom || 'PCS'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(data.materialOutScanned || data.gateEntryScanned || data.materialReturnScanned) && (
        <div className="jo-subblock">
          <div className="jo-subheading">RGP Gate &amp; Return Status</div>
          <table className="jo-table">
            <tbody>
              {data.materialOutScanned && (
                <tr className="po-scan-row">
                  <th>Material Out</th>
                  <td>
                    <strong>{data.materialOutScanned}</strong>
                    {data.materialOutScannedAt
                      ? ` • ${formatScanDate(data.materialOutScannedAt)}`
                      : ''}
                  </td>
                </tr>
              )}
              {data.gateEntryScanned && (
                <tr className="po-scan-row">
                  <th>Gate Entry</th>
                  <td>
                    <strong>{data.gateEntryScanned}</strong>
                    {data.gateEntryScannedAt
                      ? ` • ${formatScanDate(data.gateEntryScannedAt)}`
                      : ''}
                  </td>
                </tr>
              )}
              {data.materialReturnScanned && (
                <tr className="po-scan-row">
                  <th>Material Return</th>
                  <td>
                    <strong>{data.materialReturnScanned}</strong>
                    {data.materialReturnScannedAt
                      ? ` • ${formatScanDate(data.materialReturnScannedAt)}`
                      : ''}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function renderFormattedText(text: string) {
  const cleaned = cleanLegacyEmojis(text);
  const lines = cleaned.split('\n');

  return lines.map((line, lineIdx) => {
    const trimmed = line.replace(/\*/g, '').trim();
    const photoMatch = trimmed.match(/^\[PHOTO:(https?:\/\/[^\]]+)\]$/);
    if (photoMatch) {
      const imgUrl = photoMatch[1];
      return (
        <a
          key={lineIdx}
          href={imgUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="chat-photo-link"
        >
          <img src={imgUrl} alt="Job Order" className="chat-photo-img" loading="lazy" referrerPolicy="no-referrer" />
        </a>
      );
    }

    const isUrgentTopLine =
      lineIdx === 0 &&
      (trimmed.toUpperCase().includes('URGENT LOT') || trimmed.toUpperCase().startsWith('LOT '));

    return (
      <div key={lineIdx} className={isUrgentTopLine ? 'urgent-top-line' : undefined}>
        {renderLineSegments(line)}
        {line === '' ? '\u00A0' : null}
      </div>
    );
  });
}

interface OverdueAlertPayload {
  lotNumber: string;
  date: string;
  overdueStages: Array<{
    department: string;
    person: string;
    targetDate: string;
    daysOverdue: number;
  }>;
  overdueRgps: Array<{
    rgpNo: string;
    vendor: string;
    rgpType: string;
    expectedReturnDate: string;
    daysOverdue: number;
  }>;
}

function OverdueAlertView({ text }: { text: string }) {
  const match = text.match(/\[OVERDUE_ALERT:(\{[\s\S]*\})\]/);
  if (!match) return <div>{renderFormattedText(text)}</div>;
  let data: OverdueAlertPayload;
  try {
    data = JSON.parse(match[1]) as OverdueAlertPayload;
  } catch {
    return <div>{renderFormattedText(text)}</div>;
  }

  return (
    <div className="jo-wrap">
      <div className="po-banner" style={{ background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b' }}>
        <span>OVERDUE ALERT • LOT {data.lotNumber}</span>
        <span className="po-status-pill" style={{ background: '#dc2626', color: '#fff' }}>
          {data.date}
        </span>
      </div>

      {data.overdueStages.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading" style={{ borderLeftColor: '#dc2626', color: '#991b1b' }}>
            Delayed Timeline Stages
          </div>
          <table className="jo-table">
            <thead>
              <tr>
                <th>Stage</th>
                <th>Person</th>
                <th>Overdue</th>
              </tr>
            </thead>
            <tbody>
              {data.overdueStages.map((s, idx) => (
                <tr key={idx}>
                  <td style={{ fontWeight: 700 }}>{s.department}</td>
                  <td>{s.person}</td>
                  <td style={{ color: '#dc2626', fontWeight: 700 }}>
                    +{s.daysOverdue}d (Target {s.targetDate})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.overdueRgps.length > 0 && (
        <div className="jo-subblock">
          <div className="jo-subheading" style={{ borderLeftColor: '#d97706', color: '#92400e' }}>
            Overdue RGP Returns
          </div>
          <table className="jo-table">
            <thead>
              <tr>
                <th>RGP No</th>
                <th>Vendor</th>
                <th>Overdue</th>
              </tr>
            </thead>
            <tbody>
              {data.overdueRgps.map((r, idx) => (
                <tr key={idx}>
                  <td style={{ fontWeight: 700 }}>{r.rgpNo}</td>
                  <td>{r.vendor || r.rgpType}</td>
                  <td style={{ color: '#b45309', fontWeight: 700 }}>+{r.daysOverdue}d</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function MessageList({
  messages,
  seenBy = [],
  typingUsers = [],
  isSending,
  isLoading = false,
  hasMoreMessages = false,
  isLoadingOlder = false,
  onLoadOlderMessages,
  isGroupChat = false,
  currentUserId,
  searchQuery = '',
  activeSearchMessageId = null,
  onQuickPrompt,
  onPhotoClick,
  onMessageSelect,
  onJumpToMessage,
  onToggleReaction,
}: MessageListProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const msgRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [expandedSeenMsgId, setExpandedSeenMsgId] = useState<number | null>(null);
  const prevFirstMsgIdRef = useRef<number | null>(null);
  const prevLastMsgIdRef = useRef<number | null>(null);
  const prevScrollHeightRef = useRef<number>(0);

  useEffect(() => {
    const el = listRef.current;
    const firstId = messages[0]?.id ?? null;
    const lastId = messages[messages.length - 1]?.id ?? null;
    const prependedOlder =
      prevFirstMsgIdRef.current !== null &&
      firstId !== null &&
      firstId < prevFirstMsgIdRef.current &&
      lastId === prevLastMsgIdRef.current;

    if (prependedOlder && el) {
      const delta = el.scrollHeight - prevScrollHeightRef.current;
      if (delta > 0) {
        el.scrollTop += delta;
      }
    } else if (!searchQuery) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }

    prevFirstMsgIdRef.current = firstId;
    prevLastMsgIdRef.current = lastId;
    if (el) prevScrollHeightRef.current = el.scrollHeight;
  }, [messages, isSending, searchQuery]);

  useEffect(() => {
    if (activeSearchMessageId != null && msgRefs.current[activeSearchMessageId]) {
      msgRefs.current[activeSearchMessageId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeSearchMessageId]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 180);
  };

  return (
    <div
      ref={listRef}
      className="message-list"
      role="log"
      aria-live="polite"
      onScroll={handleScroll}
    >
      {hasMoreMessages && !isLoading && (
        <div className="load-older-row">
          <button
            type="button"
            className="load-older-btn"
            disabled={isLoadingOlder}
            onClick={() => {
              if (listRef.current) {
                prevScrollHeightRef.current = listRef.current.scrollHeight;
              }
              onLoadOlderMessages?.();
            }}
          >
            {isLoadingOlder ? 'Loading older messages...' : 'Load older messages'}
          </button>
        </div>
      )}

      {isLoading && messages.length === 0 ? (
        <div className="messages-loading-state" role="status" aria-live="polite">
          <span className="chat-spinner lg" />
          <span className="messages-loading-text">Loading chat messages...</span>
          <div className="msg-skeleton-bubble left" />
          <div className="msg-skeleton-bubble right" />
          <div className="msg-skeleton-bubble left short" />
        </div>
      ) : messages.length === 0 && !isSending ? (
        <div className="glass-card" style={{ margin: 'auto', maxWidth: 340, textAlign: 'center' }}>
          <h2 style={{ fontSize: '1.15rem', marginBottom: '0.35rem' }}>Ambulance Lot</h2>
          <p style={{ fontSize: '0.9rem', color: '#64748b', marginBottom: '0.9rem' }}>
            Check your assigned lot timelines, job orders, or bay status.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', justifyContent: 'center' }}>
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="quick-bar-chip"
                onClick={() => onQuickPrompt(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      ) : (
        messages.map((msg, idx) => {
          const callLogMatch = msg.content.match(/^\[CALL_LOG:(\{[\s\S]*\})\]$/);
          if (callLogMatch) {
            try {
              const log = JSON.parse(callLogMatch[1]) as {
                status: 'missed' | 'declined' | 'completed';
                callType: 'audio' | 'video';
                text: string;
              };
              return (
                <div key={msg.id} className="call-log-row">
                  <div className={`call-log-pill ${log.status}`}>
                    <span>{log.text}</span>
                    <span className="call-log-time">{formatTime(msg.created_at)}</span>
                  </div>
                </div>
              );
            } catch {
              // Fall through to normal rendering
            }
          }

          const isCritical =
            !msg.deleted_for_everyone && msg.content.trim().startsWith('[CRITICAL]');
          const criticalBody = isCritical
            ? msg.content.trim().replace(/^\[CRITICAL\]\s*/, '')
            : '';
          const audioMatch = msg.content.match(
            /^\[AUDIO:(\d+):(data:audio\/[^\]]+)\](?:\n([\s\S]+))?$/
          );
          const isAudio = Boolean(audioMatch);
          const photoMatch = msg.content.match(
            /^\[PHOTO:(data:image\/[^\]]+)\](?:\n([\s\S]+))?$/
          );
          const isPhoto = Boolean(photoMatch);
          const videoMatch = msg.content.match(
            /^\[VIDEO:(data:video\/[^\]]+)\](?:\n([\s\S]+))?$/
          );
          const isVideo = Boolean(videoMatch);
          const docMatch = msg.content.match(
            /^\[DOC:([^:\]]+):(data:[^\]]+)\](?:\n([\s\S]+))?$/
          );
          const isDoc = Boolean(docMatch);
          const isOverdueAlert =
            msg.role === 'assistant' && msg.content.includes('[OVERDUE_ALERT:');
          const isStitchingStatus =
            msg.role === 'assistant' && msg.content.includes('[STITCHING_STATUS:');
          const isPurchaseOrder =
            msg.role === 'assistant' && msg.content.includes('[PURCHASE_ORDER:');
          const isZipDoriIssue =
            msg.role === 'assistant' && msg.content.includes('[ZIP_DORI_ISSUE:');
          const isChallanInfo =
            msg.role === 'assistant' && msg.content.includes('[CHALLAN_INFO:');
          const isRgpInfo = msg.role === 'assistant' && msg.content.includes('[RGP_INFO:');
          const isCuttingMatrix =
            msg.role === 'assistant' && msg.content.includes('[CUTTING_MATRIX:');
          const isTimeline =
            msg.role === 'assistant' && msg.content.includes('DEFINED TIMELINE');
          const isJobOrder = msg.role === 'assistant' && msg.content.includes('JOB ORDER:');
          const isRichCard =
            isOverdueAlert ||
            isStitchingStatus ||
            isPurchaseOrder ||
            isZipDoriIssue ||
            isChallanInfo ||
            isRgpInfo ||
            isCuttingMatrix ||
            isTimeline ||
            isJobOrder;
          const isMine =
            msg.sender_user_id != null
              ? Number(msg.sender_user_id) === Number(currentUserId)
              : msg.role === 'user';
          const alignClass = isMine ? 'user' : 'assistant';
          const senderLabel = msg.sender_name || 'Ambulance Lot Timeline';

          const prevMsg = idx > 0 ? messages[idx - 1] : null;
          const dateKey = getDateKey(msg.created_at);
          const prevDateKey = prevMsg ? getDateKey(prevMsg.created_at) : '';
          const showDateSeparator = Boolean(dateKey) && dateKey !== prevDateKey;
          const samePrevSender =
            Boolean(prevMsg) &&
            !isRichCard &&
            !(
              prevMsg!.role === 'assistant' &&
              (prevMsg!.content.includes('[STITCHING_STATUS:') ||
                prevMsg!.content.includes('[PURCHASE_ORDER:') ||
                prevMsg!.content.includes('[ZIP_DORI_ISSUE:') ||
                prevMsg!.content.includes('[CHALLAN_INFO:') ||
                prevMsg!.content.includes('[RGP_INFO:') ||
                prevMsg!.content.includes('[CUTTING_MATRIX:') ||
                prevMsg!.content.includes('DEFINED TIMELINE') ||
                prevMsg!.content.includes('JOB ORDER:'))
            ) &&
            (prevMsg!.sender_user_id != null && msg.sender_user_id != null
              ? prevMsg!.sender_user_id === msg.sender_user_id
              : prevMsg!.role === msg.role && (prevMsg!.sender_name || '') === (msg.sender_name || ''));

          const isDeleted = Boolean(msg.deleted_for_everyone);
          const canSelect = !isDeleted;
          const isAutoMessage =
            isGroupChat && msg.role === 'assistant' && msg.sender_user_id == null;
          const msgSeenUsers = isAutoMessage
            ? seenBy.filter((s) => Number(s.lastReadMessageId) >= Number(msg.id))
            : [];
          const isSeenExpanded = expandedSeenMsgId === msg.id;

          const isSearchMatch =
            Boolean(searchQuery.trim()) &&
            msg.content.toLowerCase().includes(searchQuery.trim().toLowerCase());
          const isActiveSearchMatch = activeSearchMessageId === msg.id;

          return (
            <div key={msg.id}>
              {showDateSeparator && (
                <div className="date-divider-row">
                  <span className="date-divider-line" />
                  <span className="date-divider-label">{formatDateLabel(msg.created_at)}</span>
                  <span className="date-divider-line" />
                </div>
              )}
              <div
                ref={(el) => {
                  msgRefs.current[msg.id] = el;
                }}
                className={`message-row ${alignClass} ${samePrevSender ? 'grouped' : ''}`}
              >
                <div
                  className={`message-bubble ${isRichCard ? 'rich' : 'compact'} ${
                    canSelect ? 'selectable' : ''
                  } ${isCritical ? 'critical-bubble' : ''} ${
                    isActiveSearchMatch ? 'search-active' : isSearchMatch ? 'search-match' : ''
                  }`}
                  onClick={() => {
                    if (canSelect) onMessageSelect?.(msg);
                  }}
                  onContextMenu={(e) => {
                    if (canSelect) {
                      e.preventDefault();
                      onMessageSelect?.(msg);
                    }
                  }}
                >
                {isGroupChat && !samePrevSender && (
                  <div className={`wa-sender-name ${isMine && !isCritical ? 'mine' : ''}`}>
                    {isMine ? `${msg.sender_name || 'You'} (You)` : senderLabel}
                    {Boolean(msg.is_pinned) && (
                      <span className="pin-chip">Pinned</span>
                    )}
                  </div>
                )}
                {!isGroupChat && Boolean(msg.is_pinned) && (
                  <div className="pin-chip" style={{ marginBottom: 4 }}>Pinned</div>
                )}
                {msg.replyTo && !isDeleted && (
                  <div
                    className="wa-reply-quote"
                    onClick={(e) => {
                      e.stopPropagation();
                      onJumpToMessage?.(msg.replyTo!.id);
                    }}
                  >
                    <span className="wa-reply-sender">{msg.replyTo.sender_name}</span>
                    <span className="wa-reply-text">{formatReplySnippet(msg.replyTo.content)}</span>
                  </div>
                )}
                {isCritical && (
                  <div className="critical-badge">CRITICAL REQUIREMENT</div>
                )}
                {isDeleted ? (
                  <div className="wa-inline-body">
                    <span className="wa-deleted-text">This message was deleted</span>
                    <span className="wa-inline-meta">
                      <span className="message-time">{formatTime(msg.created_at)}</span>
                    </span>
                  </div>
                ) : isCritical ? (
                  <div className="wa-inline-body">
                    <span className="wa-msg-text critical-text">
                      {renderFormattedText(criticalBody)}
                    </span>
                    <span className="wa-inline-meta">
                      <span className="message-time">{formatTime(msg.created_at)}</span>
                      {isMine && (
                        <span className="message-ticks" aria-label="Read">
                          ✓✓
                        </span>
                      )}
                    </span>
                  </div>
                ) : isAudio && audioMatch ? (
                  <div className="wa-audio-msg">
                    <audio controls src={audioMatch[2]} className="wa-audio-player" preload="metadata" />
                    {audioMatch[3] && (
                      <div className="wa-audio-caption">{renderFormattedText(audioMatch[3])}</div>
                    )}
                    <div className="wa-audio-meta">
                      <span>
                        {Math.floor(Number(audioMatch[1]) / 60)}:
                        {String(Number(audioMatch[1]) % 60).padStart(2, '0')}
                      </span>
                      <span className="wa-inline-meta">
                        <span className="message-time">{formatTime(msg.created_at)}</span>
                        {isMine && (
                          <span className="message-ticks" aria-label="Read">
                            ✓✓
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                ) : isPhoto && photoMatch ? (
                  <div className="wa-photo-msg">
                    <img
                      src={photoMatch[1]}
                      alt="Shared photo"
                      className="wa-shared-photo"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPhotoClick?.(photoMatch[1]);
                      }}
                    />
                    {photoMatch[2] && (
                      <div className="wa-audio-caption">{renderFormattedText(photoMatch[2])}</div>
                    )}
                    <div className="wa-inline-meta" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                      <span className="message-time">{formatTime(msg.created_at)}</span>
                      {isMine && (
                        <span className="message-ticks" aria-label="Read">
                          ✓✓
                        </span>
                      )}
                    </div>
                  </div>
                ) : isVideo && videoMatch ? (
                  <div className="wa-photo-msg" onClick={(e) => e.stopPropagation()}>
                    <video
                      controls
                      playsInline
                      preload="metadata"
                      src={videoMatch[1]}
                      className="wa-shared-video"
                    />
                    {videoMatch[2] && (
                      <div className="wa-audio-caption">{renderFormattedText(videoMatch[2])}</div>
                    )}
                    <div className="wa-inline-meta" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                      <span className="message-time">{formatTime(msg.created_at)}</span>
                      {isMine && (
                        <span className="message-ticks" aria-label="Read">
                          ✓✓
                        </span>
                      )}
                    </div>
                  </div>
                ) : isDoc && docMatch ? (
                  <div className="wa-doc-msg" onClick={(e) => e.stopPropagation()}>
                    <a href={docMatch[2]} download={docMatch[1]} className="wa-doc-link">
                      <span className="wa-doc-icon">PDF / DOC</span>
                      <span className="wa-doc-name">{docMatch[1]}</span>
                    </a>
                    {docMatch[3] && (
                      <div className="wa-audio-caption">{renderFormattedText(docMatch[3])}</div>
                    )}
                    <div className="wa-inline-meta" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
                      <span className="message-time">{formatTime(msg.created_at)}</span>
                    </div>
                  </div>
                ) : isOverdueAlert ? (
                  <OverdueAlertView text={msg.content} />
                ) : isStitchingStatus ? (
                  <StitchingStatusTableView text={msg.content} />
                ) : isZipDoriIssue ? (
                  <ZipDoriIssueView text={msg.content} />
                ) : isChallanInfo ? (
                  <ChallanInfoView text={msg.content} />
                ) : isRgpInfo ? (
                  <RgpInfoView text={msg.content} />
                ) : isPurchaseOrder ? (
                  <PurchaseOrderTableView text={msg.content} onPhotoClick={onPhotoClick} />
                ) : isCuttingMatrix ? (
                  <CuttingMatrixTableView text={msg.content} />
                ) : isTimeline ? (
                  <TimelineTableView text={msg.content} />
                ) : isJobOrder ? (
                  <JobOrderTableView text={msg.content} onPhotoClick={onPhotoClick} />
                ) : (
                  <div className="wa-inline-body">
                    <span className="wa-msg-text">{renderFormattedText(msg.content)}</span>
                    <span className="wa-inline-meta">
                      <span className="message-time">{formatTime(msg.created_at)}</span>
                      {isMine && (
                        <span className="message-ticks" aria-label="Read">
                          ✓✓
                        </span>
                      )}
                      {isAutoMessage && (
                        <button
                          type="button"
                          className={`auto-seen-pill ${msgSeenUsers.length > 0 ? 'seen' : 'unseen'}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedSeenMsgId((prev) => (prev === msg.id ? null : msg.id));
                          }}
                          title="Click to check who saw this automatic message"
                        >
                          {msgSeenUsers.length > 0
                            ? `✓✓ Seen (${msgSeenUsers.length})`
                            : '✓ Not seen'}
                        </button>
                      )}
                    </span>
                  </div>
                )}
                {isRichCard && (
                  <div className="message-footer">
                    <span className="message-time">{formatTime(msg.created_at)}</span>
                    {isMine && (
                      <span className="message-ticks" aria-label="Read">
                        ✓✓
                      </span>
                    )}
                    {isAutoMessage && (
                      <button
                        type="button"
                        className={`auto-seen-pill ${msgSeenUsers.length > 0 ? 'seen' : 'unseen'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedSeenMsgId((prev) => (prev === msg.id ? null : msg.id));
                        }}
                        title="Click to check who saw this automatic message"
                      >
                        {msgSeenUsers.length > 0
                          ? `✓✓ Seen (${msgSeenUsers.length})`
                          : '✓ Not seen'}
                      </button>
                    )}
                  </div>
                )}
                {isAutoMessage && isSeenExpanded && (
                  <div className="auto-seen-details" onClick={(e) => e.stopPropagation()}>
                    {msgSeenUsers.length > 0 ? (
                      <>
                        <div className="auto-seen-title">Seen by ({msgSeenUsers.length})</div>
                        <div className="auto-seen-list">
                          {msgSeenUsers.map((u) => (
                            <span key={u.userId} className="auto-seen-user">
                              {u.fullName}
                              {u.seenAt ? ` • ${formatTime(u.seenAt)}` : ''}
                            </span>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="auto-seen-empty">Not seen by any other member yet.</div>
                    )}
                  </div>
                )}
                {msg.reactions && msg.reactions.length > 0 && (
                  <div className="reaction-bar" onClick={(e) => e.stopPropagation()}>
                    {msg.reactions.map((r) => (
                      <button
                        key={r.emoji}
                        type="button"
                        className={`reaction-pill ${r.reactedByMe ? 'mine' : ''}`}
                        title={r.users.join(', ')}
                        onClick={() => onToggleReaction?.(msg.id, r.emoji)}
                      >
                        <span>{r.emoji}</span>
                        <span>{r.count}</span>
                      </button>
                    ))}
                  </div>
                )}
                </div>
              </div>
            </div>
          );
        })
      )}

      {isGroupChat && messages.length > 0 && seenBy.length > 0 && (() => {
        const lastMsgId = messages[messages.length - 1].id;
        const viewers = seenBy.filter((s) => s.lastReadMessageId >= lastMsgId);
        if (viewers.length === 0) return null;
        const names = viewers.slice(0, 4).map((v) => v.fullName).join(', ');
        const extra = viewers.length > 4 ? ` +${viewers.length - 4}` : '';
        return (
          <div className="seen-by-bar">
            Seen by {names}{extra}
          </div>
        );
      })()}

      {typingUsers.length > 0 && (
        <div className="typing-indicator-bar">
          <span>
            {typingUsers.slice(0, 2).join(', ')} {typingUsers.length > 1 ? 'are' : 'is'} typing...
          </span>
        </div>
      )}

      {isSending && (
        <div className="message-row assistant">
          <div className="message-bubble" aria-label="Typing">
            <div className="typing-dots">
              <span />
              <span />
              <span />
            </div>
          </div>
        </div>
      )}

      {showScrollBottom && (
        <button
          type="button"
          className="scroll-latest-btn"
          aria-label="Scroll to latest message"
          onClick={() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' })}
        >
          ↓
        </button>
      )}

      <div ref={bottomRef} />
    </div>
  );
}
