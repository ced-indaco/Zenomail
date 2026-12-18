import React from 'react';
import { AlertCircle, Check, CheckCheck } from 'lucide-react';
import type { ParsedMessage, ThreadSummary } from '../lib/gmailApi';
import type { FollowUpItem } from '../lib/followUpService';
import type { ZenoEmailLifecycle } from '../lib/lifecycleService';
import type { ChatMessage } from '../lib/workspaceApis';
import { normalizeEmailKey } from '../lib/presenceService';

export type MessageDeliveryState = 'sent' | 'delivered' | 'read' | 'failed';

export interface MessageTickResult {
  state: MessageDeliveryState;
  tooltip: string;
}

const FRESH_DISPATCH_WINDOW_MS = 15_000;

export function isDsnBounceSender(fromEmail: string, fromName = ''): boolean {
  return /mailer-daemon|postmaster|delivery\s+subsystem|mail\s+delivery/i.test(
    `${fromEmail} ${fromName}`
  );
}

export function isBounceMessageSummary(
  fromEmail: string,
  fromName: string,
  subject: string,
  snippet: string
): boolean {
  if (!isDsnBounceSender(fromEmail, fromName)) return false;
  return /fail|undeliver|non recapit|bounce|550|5\.1\.1|errore|returned mail/i.test(
    `${subject} ${snippet}`
  );
}

export function isReadReceiptMessageSummary(subject: string, snippet: string): boolean {
  if (/^(?:Letto|Read|Conferma di lettura|Return Receipt):/i.test(subject || '')) {
    return true;
  }
  return /disposition-notification|conferma di lettura|è stato letto|messaggio.*stato letto|was read on/i.test(
    `${subject} ${snippet}`
  );
}

function isSelfEmailMatch(email: string | undefined, selfEmail: string | undefined): boolean {
  if (!email || !selfEmail) return false;
  return normalizeEmailKey(email) === normalizeEmailKey(selfEmail);
}

function isMessageOutbound(msg: ParsedMessage, userEmail: string): boolean {
  const labels = msg.labelIds || [];
  if (labels.includes('DRAFT') || msg.isDraft) return false;
  return labels.includes('SENT') || isSelfEmailMatch(msg.fromEmail, userEmail);
}

export function computeEmailMessageTickState(params: {
  msg: ParsedMessage;
  threadMessages: ParsedMessage[];
  userEmail: string;
  followUp?: FollowUpItem | null;
  lifecycle?: ZenoEmailLifecycle | null;
  isLatestOutboundInThread?: boolean;
  nowMs?: number;
}): MessageTickResult | null {
  const {
    msg,
    threadMessages,
    userEmail,
    followUp,
    lifecycle,
    isLatestOutboundInThread = false,
    nowMs = Date.now(),
  } = params;

  if (!isMessageOutbound(msg, userEmail)) return null;

  const laterMsgs = threadMessages.filter(
    (other) => other.id !== msg.id && other.internalDate >= msg.internalDate
  );

  const hasBounce = laterMsgs.some((other) =>
    isBounceMessageSummary(other.fromEmail, other.fromName, other.subject, other.snippet)
  );
  if (hasBounce) {
    return {
      state: 'failed',
      tooltip: 'Errore di recapito rilevato (Mail Delivery Subsystem)',
    };
  }

  const hasRecipientReplyOrMdn = laterMsgs.some((other) => {
    if (other.isDraft || (other.labelIds || []).includes('DRAFT')) return false;
    if (isBounceMessageSummary(other.fromEmail, other.fromName, other.subject, other.snippet)) {
      return false;
    }
    if (isReadReceiptMessageSummary(other.subject, other.snippet)) return true;
    const otherIsSelf =
      isSelfEmailMatch(other.fromEmail, userEmail) ||
      ((other.labelIds || []).includes('SENT') && !(other.labelIds || []).includes('INBOX'));
    return !otherIsSelf && other.internalDate > msg.internalDate;
  });

  const externalConfirmedRead =
    isLatestOutboundInThread &&
    (followUp?.status === 'replied' || lifecycle?.replyStatus === 'replied');

  if (hasRecipientReplyOrMdn || externalConfirmedRead) {
    return {
      state: 'read',
      tooltip: 'Consegnata e letta dal destinatario (risposta o conferma di lettura ricevuta)',
    };
  }

  if (msg.internalDate > 0 && nowMs - msg.internalDate < FRESH_DISPATCH_WINDOW_MS) {
    return {
      state: 'sent',
      tooltip: 'Email inviata al server Gmail (verifica recapito in corso)',
    };
  }

  return {
    state: 'delivered',
    tooltip:
      'Consegnata senza errori di recapito (le spunte azzurre si attivano alla risposta o conferma di lettura)',
  };
}

export function computeThreadRowTickState(params: {
  thread: ThreadSummary;
  activeFolder: string;
  userEmail: string;
  followUp?: FollowUpItem | null;
  lifecycle?: ZenoEmailLifecycle | null;
  nowMs?: number;
}): MessageTickResult | null {
  const { thread, activeFolder, userEmail, followUp, lifecycle, nowMs = Date.now() } = params;
  const last = thread.lastMessage;
  if (!last) return null;

  if (last.isDraft || (last.labelIds || []).includes('DRAFT')) {
    return null;
  }

  const msgs = thread.messages || [];
  if (msgs.length > 0) {
    const outbounds = msgs.filter((m) => isMessageOutbound(m, userEmail));
    const latestOutbound = outbounds[outbounds.length - 1];
    if (!latestOutbound) return null;
    const lastIsSelf = latestOutbound.id === last.id;
    if (!lastIsSelf && activeFolder !== 'SENT') return null;
    return computeEmailMessageTickState({
      msg: latestOutbound,
      threadMessages: msgs,
      userEmail,
      followUp,
      lifecycle,
      isLatestOutboundInThread: true,
      nowMs,
    });
  }

  const lastIsSelf =
    isSelfEmailMatch(last.fromEmail, userEmail) ||
    ((last.labelIds || []).includes('SENT') && !(last.labelIds || []).includes('INBOX'));

  if (!lastIsSelf && activeFolder !== 'SENT') return null;

  if (isBounceMessageSummary(last.fromEmail, last.fromName, last.subject, last.snippet)) {
    return {
      state: 'failed',
      tooltip: 'Errore di recapito rilevato (Mail Delivery Subsystem)',
    };
  }

  const toList = thread.messageToList || [];
  let hasReplyAfterOutbound = false;
  if (toList.length > 1) {
    let seenOutbound = false;
    for (const entry of toList) {
      const entryIsSelf = isSelfEmailMatch(entry.fromEmail, userEmail);
      if (entryIsSelf) {
        seenOutbound = true;
      } else if (seenOutbound && !isDsnBounceSender(entry.fromEmail)) {
        hasReplyAfterOutbound = true;
        break;
      }
    }
  } else if (activeFolder === 'SENT' && !lastIsSelf && !isDsnBounceSender(last.fromEmail, last.fromName)) {
    hasReplyAfterOutbound = true;
  }

  if (
    hasReplyAfterOutbound ||
    isReadReceiptMessageSummary(last.subject, last.snippet) ||
    followUp?.status === 'replied' ||
    lifecycle?.replyStatus === 'replied'
  ) {
    return {
      state: 'read',
      tooltip: 'Consegnata e letta dal destinatario (risposta o conferma di lettura ricevuta)',
    };
  }

  if (last.internalDate > 0 && nowMs - last.internalDate < FRESH_DISPATCH_WINDOW_MS) {
    return {
      state: 'sent',
      tooltip: 'Email inviata al server Gmail (verifica recapito in corso)',
    };
  }

  return {
    state: 'delivered',
    tooltip:
      'Consegnata senza errori di recapito (le spunte azzurre si attivano alla risposta o conferma di lettura)',
  };
}

export function computeChatMessageTickState(params: {
  msg: ChatMessage;
  msgIndex: number;
  allMessages: ChatMessage[];
  isSelf: boolean;
  isBotDm?: boolean;
  hasInvitedPending?: boolean;
  myMemberId?: string;
  userName?: string;
}): MessageTickResult | null {
  const {
    msg,
    msgIndex,
    allMessages,
    isSelf,
    isBotDm = false,
    hasInvitedPending = false,
    myMemberId,
    userName,
  } = params;

  if (!isSelf) return null;

  if (!msg.createTime || msg.name.startsWith('local-optimistic-')) {
    return {
      state: 'sent',
      tooltip: 'Messaggio inviato al server Google Chat',
    };
  }

  const msgTs = Date.parse(msg.createTime) || 0;
  const hasLaterOtherReply = allMessages.some((other, idx) => {
    if (idx <= msgIndex) return false;
    const otherSenderId = other.sender?.name || '';
    const otherName = other.sender?.displayName || '';
    const otherIsSelf =
      Boolean(myMemberId && otherSenderId === myMemberId) ||
      Boolean(userName && otherName && otherName.toLowerCase() === userName.toLowerCase());
    if (otherIsSelf) return false;
    const otherTs = other.createTime ? Date.parse(other.createTime) : 0;
    return otherTs >= msgTs;
  });

  if (hasLaterOtherReply) {
    return {
      state: 'read',
      tooltip: 'Consegnato e letto (il destinatario ha risposto in chat dopo questo messaggio)',
    };
  }

  if (hasInvitedPending && !isBotDm) {
    return {
      state: 'sent',
      tooltip: 'Messaggio inviato (in attesa che il destinatario accetti la chat)',
    };
  }

  return {
    state: 'delivered',
    tooltip: 'Messaggio consegnato nello spazio Google Chat',
  };
}

interface MessageStatusTicksProps {
  state: MessageDeliveryState;
  tone?: 'light' | 'blueBubble';
  tooltip?: string;
  showLabel?: boolean;
  className?: string;
}

export const MessageStatusTicks: React.FC<MessageStatusTicksProps> = ({
  state,
  tone = 'light',
  tooltip,
  showLabel = false,
  className = '',
}) => {
  const defaultTitle =
    state === 'sent'
      ? 'Messaggio inviato'
      : state === 'delivered'
      ? 'Messaggio consegnato'
      : state === 'read'
      ? 'Messaggio consegnato e letto'
      : 'Errore di recapito';

  const title = tooltip || defaultTitle;

  const colorClass =
    state === 'failed'
      ? tone === 'blueBubble'
        ? 'text-rose-200'
        : 'text-rose-500 dark:text-rose-400'
      : state === 'read'
      ? tone === 'blueBubble'
        ? 'text-sky-300'
        : 'text-sky-500 dark:text-sky-400'
      : state === 'delivered'
      ? tone === 'blueBubble'
        ? 'text-white/80'
        : 'text-slate-400 dark:text-slate-500'
      : tone === 'blueBubble'
      ? 'text-white/70'
      : 'text-slate-400 dark:text-slate-500';

  const labelText =
    state === 'sent'
      ? 'Inviato'
      : state === 'delivered'
      ? 'Consegnato'
      : state === 'read'
      ? 'Letto'
      : 'Non recapitato';

  return (
    <span
      title={title}
      aria-label={title}
      className={`inline-flex shrink-0 items-center gap-0.5 select-none ${colorClass} ${className}`}
    >
      {state === 'sent' && <Check className="h-3.5 w-3.5" strokeWidth={2.25} />}
      {(state === 'delivered' || state === 'read') && (
        <CheckCheck className="h-3.5 w-3.5" strokeWidth={2.25} />
      )}
      {state === 'failed' && <AlertCircle className="h-3.5 w-3.5" strokeWidth={2.25} />}
      {showLabel && <span className="text-[10px] font-medium">{labelText}</span>}
    </span>
  );
};
