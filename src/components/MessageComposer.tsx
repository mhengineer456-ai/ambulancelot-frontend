import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { ChatMessage } from '../api/client';
import { IconAlert, IconMic } from './Icons';

export interface MentionMember {
  name: string;
  role: string;
}

interface MessageComposerProps {
  disabled: boolean;
  isGroupChat?: boolean;
  groupMembers?: MentionMember[];
  replyingTo?: ChatMessage | null;
  onCancelReply?: () => void;
  onTyping?: (isTyping: boolean) => void;
  error: string | null;
  onDismissError: () => void;
  onSend: (text: string) => Promise<void>;
}

const QUICK_ACTIONS = ['My lots', 'Help'];

export function MessageComposer({
  disabled,
  isGroupChat = false,
  groupMembers = [],
  replyingTo = null,
  onCancelReply,
  onTyping,
  error,
  onDismissError,
  onSend,
}: MessageComposerProps) {
  const [text, setText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [isCritical, setIsCritical] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const recordSecRef = useRef(0);
  const captionRef = useRef('');

  useEffect(() => {
    captionRef.current = text;
  }, [text]);

  useEffect(() => {
    if (!isRecording) return;
    recordSecRef.current = 0;
    setRecordSec(0);
    const t = setInterval(() => {
      recordSecRef.current += 1;
      setRecordSec(recordSecRef.current);
    }, 1000);
    return () => clearInterval(t);
  }, [isRecording]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  const resetHeight = () => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleInput = (value: string) => {
    setText(value);
    if (onTyping) {
      onTyping(Boolean(value.trim()));
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      if (value.trim()) {
        typingTimerRef.current = window.setTimeout(() => onTyping(false), 2000);
      }
    }
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
    }

    if (isGroupChat && groupMembers.length > 0) {
      const match = value.match(/(?:^|\s)@([^\s@]*)$/);
      setMentionQuery(match ? match[1].toLowerCase() : null);
    } else {
      setMentionQuery(null);
    }
  };

  const insertMention = (memberName: string) => {
    const replaced = text.replace(/(^|\s)@([^\s@]*)$/, `$1@${memberName} `);
    setText(replaced);
    setMentionQuery(null);
    textareaRef.current?.focus();
  };

  const submitMessage = async () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    const payload = isCritical ? `[CRITICAL] ${trimmed}` : trimmed;
    setText('');
    onTyping?.(false);
    setIsCritical(false);
    setMentionQuery(null);
    resetHeight();
    await onSend(payload);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setMicError('File is too large (max 15 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) return;
      const caption = captionRef.current.trim();
      const isImage = file.type.startsWith('image/');
      const isVideo = file.type.startsWith('video/');
      const safeName = file.name.replace(/[\]:\n]/g, '_');
      const payload = isImage
        ? `[PHOTO:${result}]${caption ? `\n${caption}` : ''}`
        : isVideo
          ? `[VIDEO:${result}]${caption ? `\n${caption}` : ''}`
          : `[DOC:${safeName}:${result}]${caption ? `\n${caption}` : ''}`;
      setText('');
      void onSend(payload);
    };
    reader.readAsDataURL(file);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
    if (e.key === 'Enter' && !e.shiftKey && !isTouchDevice) {
      e.preventDefault();
      void submitMessage();
    }
  };

  const startRecording = async () => {
    setMicError(null);
    setMentionQuery(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError('Audio recording requires HTTPS or localhost.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        streamRef.current = null;

        if (cancelledRef.current || chunksRef.current.length === 0) {
          return;
        }

        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        const duration = Math.max(1, recordSecRef.current);
        const caption = captionRef.current.trim();
        setText('');
        resetHeight();

        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (dataUrl) {
            const payload = caption
              ? `[AUDIO:${duration}:${dataUrl}]\n${caption}`
              : `[AUDIO:${duration}:${dataUrl}]`;
            void onSend(payload);
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(250);
      setIsRecording(true);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : 'Microphone access denied.');
    }
  };

  const stopAndSendRecording = () => {
    cancelledRef.current = false;
    setIsRecording(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    setIsRecording(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const filteredMembers =
    mentionQuery !== null
      ? groupMembers.filter((m) => m.name.toLowerCase().includes(mentionQuery))
      : [];

  const displayError = micError || error;
  const formattedSec = `${Math.floor(recordSec / 60)}:${String(recordSec % 60).padStart(2, '0')}`;

  return (
    <div className="composer-wrap">
      {filteredMembers.length > 0 && (
        <div className="mention-picker" role="listbox" aria-label="Tag group member">
          {filteredMembers.map((member) => (
            <button
              key={member.name}
              type="button"
              className="mention-option"
              onClick={() => insertMention(member.name)}
            >
              <span className="mention-name">@{member.name}</span>
              <span className="mention-role">{member.role}</span>
            </button>
          ))}
        </div>
      )}

      {displayError && (
        <div className="error-banner" role="alert">
          <span>{displayError}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ color: '#b91c1c', minWidth: 28, minHeight: 28, fontSize: '0.9rem' }}
            onClick={() => {
              setMicError(null);
              onDismissError();
            }}
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}

      {!isGroupChat && (
        <div className="quick-bar">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action}
              type="button"
              className="quick-bar-chip"
              disabled={disabled}
              onClick={() => void onSend(action)}
            >
              {action}
            </button>
          ))}
        </div>
      )}

      {replyingTo && (
        <div className="reply-preview-bar">
          <div className="reply-preview-body">
            <span className="reply-preview-sender">
              Replying to {replyingTo.sender_name || 'Message'}
            </span>
            <span className="reply-preview-text">
              {replyingTo.content.replace(/\s+/g, ' ').slice(0, 75)}
            </span>
          </div>
          <button
            type="button"
            className="reply-preview-close"
            onClick={onCancelReply}
            aria-label="Cancel reply"
          >
            ✕
          </button>
        </div>
      )}

      {isRecording ? (
        <div className="recording-wrap">
          <div className="recording-bar">
            <div className="recording-indicator">
              <span className="recording-dot" />
              <span>{formattedSec}</span>
            </div>
            <input
              type="text"
              className="recording-caption-input"
              placeholder="Add text with audio (optional)..."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="button" className="recording-cancel-btn" onClick={cancelRecording}>
              Cancel
            </button>
            <button
              type="button"
              className="send-btn"
              onClick={stopAndSendRecording}
              aria-label="Send audio"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
              </svg>
            </button>
          </div>
        </div>
      ) : (
        <form className="composer-form" onSubmit={handleSubmit}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="critical-toggle-btn"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach photo, video, or document"
            title="Attach photo, video, or document"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>
          <button
            type="button"
            className={`critical-toggle-btn ${isCritical ? 'active' : ''}`}
            disabled={disabled}
            onClick={() => setIsCritical((prev) => !prev)}
            aria-label="Mark as critical requirement"
            title="Mark as critical requirement"
          >
            <IconAlert size={16} />
          </button>
          <textarea
            ref={textareaRef}
            className={`composer-input ${isCritical ? 'critical-mode' : ''}`}
            rows={1}
            placeholder={
              isCritical
                ? 'Enter CRITICAL requirement...'
                : isGroupChat
                  ? 'Message (type @ to tag)'
                  : 'Message'
            }
            value={text}
            onChange={(e) => handleInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            aria-label="Chat message"
          />
          {text.trim() ? (
            <button
              type="submit"
              className="send-btn"
              disabled={disabled}
              aria-label="Send message"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
              </svg>
            </button>
          ) : (
            <button
              type="button"
              className="send-btn mic-btn"
              disabled={disabled}
              onClick={() => void startRecording()}
              aria-label="Record audio message"
              title="Record audio message"
            >
              <IconMic size={19} />
            </button>
          )}
        </form>
      )}
    </div>
  );
}
