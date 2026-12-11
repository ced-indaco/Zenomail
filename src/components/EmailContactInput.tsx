import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookUser } from 'lucide-react';
import type { WorkspaceContact } from '../lib/workspaceApis';
import { UserAvatar } from './UserAvatar';

export interface EmailContactInputProps {
  value: string;
  onChange: (next: string) => void;
  contacts?: WorkspaceContact[];
  multiple?: boolean;
  formatSelected?: 'name-email' | 'email';
  appendTrailingComma?: boolean;
  showDomainOption?: boolean;
  openOnFocus?: boolean;
  showPickerButton?: boolean;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  type?: 'text' | 'email';
  ariaLabel?: string;
  accentVariant?: 'blue' | 'emerald';
  className?: string;
  inputClassName?: string;
  maxResults?: number;
  excludeEmails?: string[];
  onSelectContact?: (contact: WorkspaceContact, insertedValue: string) => void;
  onFocus?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

interface DropdownRect {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

function extractEmailFromToken(token: string): string {
  const trimmed = token.trim();
  const angleMatch = trimmed.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch) return angleMatch[1].toLowerCase().trim();
  return trimmed.toLowerCase();
}

function splitActiveSegment(raw: string, multiple: boolean): { prefixParts: string[]; query: string } {
  if (!multiple) {
    return { prefixParts: [], query: raw.trim().toLowerCase() };
  }
  const parts = raw.split(',');
  const last = parts.pop() ?? '';
  return {
    prefixParts: parts.map((p) => p.trim()).filter(Boolean),
    query: last.trim().toLowerCase(),
  };
}

export const EmailContactInput: React.FC<EmailContactInputProps> = ({
  value,
  onChange,
  contacts = [],
  multiple = false,
  formatSelected = 'email',
  appendTrailingComma = false,
  showDomainOption = false,
  openOnFocus = true,
  showPickerButton = true,
  placeholder,
  disabled = false,
  required = false,
  id,
  name,
  type = 'text',
  ariaLabel,
  accentVariant = 'blue',
  className = '',
  inputClassName = '',
  maxResults = 40,
  excludeEmails,
  onSelectContact,
  onFocus,
  onBlur,
  onKeyDown,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [browseAllMode, setBrowseAllMode] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [rect, setRect] = useState<DropdownRect | null>(null);

  const dedupedContacts = useMemo(() => {
    const byEmail = new Map<string, WorkspaceContact>();
    for (const c of contacts) {
      const email = (c.email || '').trim();
      if (!email || !email.includes('@')) continue;
      const key = email.toLowerCase();
      const existing = byEmail.get(key);
      if (!existing) {
        byEmail.set(key, c);
        continue;
      }
      const existingHasRealName =
        Boolean(existing.name?.trim()) && existing.name.trim().toLowerCase() !== key;
      const candidateHasRealName =
        Boolean(c.name?.trim()) && c.name.trim().toLowerCase() !== key;
      if (
        (!existingHasRealName && candidateHasRealName) ||
        (!existing.photoUrl && Boolean(c.photoUrl))
      ) {
        byEmail.set(key, c);
      }
    }
    return Array.from(byEmail.values()).sort((a, b) => {
      const labelA = (a.name || a.email || '').toLowerCase();
      const labelB = (b.name || b.email || '').toLowerCase();
      return labelA.localeCompare(labelB, 'it');
    });
  }, [contacts]);

  const { prefixParts, query } = useMemo(
    () => splitActiveSegment(value, multiple),
    [value, multiple]
  );

  const excludedSet = useMemo(() => {
    const set = new Set<string>();
    if (multiple) {
      for (const part of prefixParts) {
        const em = extractEmailFromToken(part);
        if (em) set.add(em);
      }
    }
    if (excludeEmails) {
      for (const em of excludeEmails) {
        const clean = em.trim().toLowerCase();
        if (clean) set.add(clean);
      }
    }
    return set;
  }, [multiple, prefixParts, excludeEmails]);

  const effectiveQuery = browseAllMode ? '' : query;

  const suggestions = useMemo(() => {
    const available = dedupedContacts.filter((c) => !excludedSet.has(c.email.trim().toLowerCase()));
    if (!effectiveQuery) {
      return available.slice(0, maxResults);
    }
    const q = effectiveQuery.startsWith('@') ? effectiveQuery.slice(1) : effectiveQuery;
    const prefixMatches: WorkspaceContact[] = [];
    const otherMatches: WorkspaceContact[] = [];
    for (const c of available) {
      const cName = (c.name || '').toLowerCase();
      const cEmail = c.email.toLowerCase();
      if (effectiveQuery.startsWith('@')) {
        const domain = cEmail.split('@')[1] || '';
        if (domain.startsWith(q)) prefixMatches.push(c);
        else if (domain.includes(q)) otherMatches.push(c);
        continue;
      }
      if (cName.startsWith(effectiveQuery) || cEmail.startsWith(effectiveQuery)) {
        prefixMatches.push(c);
      } else if (cName.includes(effectiveQuery) || cEmail.includes(effectiveQuery)) {
        otherMatches.push(c);
      }
    }
    return [...prefixMatches, ...otherMatches].slice(0, maxResults);
  }, [dedupedContacts, excludedSet, effectiveQuery, maxResults]);

  const shouldRenderMenu =
    isOpen && !disabled && (suggestions.length > 0 || (browseAllMode && dedupedContacts.length === 0) || (browseAllMode && effectiveQuery === ''));

  const updatePosition = useCallback(() => {
    const anchor = wrapperRef.current;
    if (!anchor) return;
    const ownerWin = anchor.ownerDocument?.defaultView || window;
    const r = anchor.getBoundingClientRect();
    const gap = 4;
    const margin = 8;
    const spaceBelow = ownerWin.innerHeight - r.bottom - gap - margin;
    const spaceAbove = r.top - gap - margin;
    const width = Math.min(Math.max(r.width, 280), Math.max(180, ownerWin.innerWidth - margin * 2));
    const maxLeft = Math.max(margin, ownerWin.innerWidth - width - margin);
    const left = Math.max(margin, Math.min(r.left, maxLeft));

    if (spaceBelow < 180 && spaceAbove > spaceBelow) {
      setRect({
        left,
        width,
        bottom: Math.max(margin, ownerWin.innerHeight - r.top + gap),
        maxHeight: Math.min(272, Math.max(120, spaceAbove)),
      });
    } else {
      setRect({
        left,
        width,
        top: r.bottom + gap,
        maxHeight: Math.min(272, Math.max(120, spaceBelow)),
      });
    }
  }, []);

  useEffect(() => {
    if (!shouldRenderMenu) return;
    updatePosition();
    const anchor = wrapperRef.current;
    const ownerDoc = anchor?.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    const handleReposition = () => updatePosition();
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (wrapperRef.current?.contains(target)) return;
      if (dropdownRef.current?.contains(target)) return;
      setIsOpen(false);
      setBrowseAllMode(false);
    };
    ownerWin.addEventListener('resize', handleReposition);
    ownerDoc.addEventListener('scroll', handleReposition, true);
    ownerDoc.addEventListener('mousedown', handlePointerDown, true);
    return () => {
      ownerWin.removeEventListener('resize', handleReposition);
      ownerDoc.removeEventListener('scroll', handleReposition, true);
      ownerDoc.removeEventListener('mousedown', handlePointerDown, true);
    };
  }, [shouldRenderMenu, updatePosition, value, suggestions.length]);

  useEffect(() => {
    setHighlightIdx((prev) => {
      if (suggestions.length === 0) return 0;
      return Math.min(prev, suggestions.length - 1);
    });
  }, [suggestions.length]);

  useEffect(() => {
    if (!shouldRenderMenu || !dropdownRef.current) return;
    const activeEl = dropdownRef.current.querySelector<HTMLElement>(
      `[data-contact-option-idx="${highlightIdx}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [highlightIdx, shouldRenderMenu]);

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
      setBrowseAllMode(false);
    }
  }, [disabled, isOpen]);

  const commitValue = (contact: WorkspaceContact, asDomain = false) => {
    const cleanEmail = contact.email.trim();
    const domain = cleanEmail.includes('@') ? `@${cleanEmail.split('@')[1]}` : cleanEmail;
    const formatted = asDomain
      ? domain
      : formatSelected === 'name-email' &&
        contact.name?.trim() &&
        contact.name.trim().toLowerCase() !== cleanEmail.toLowerCase()
      ? `${contact.name.trim()} <${cleanEmail}>`
      : cleanEmail;

    if (multiple) {
      const nextParts = [...prefixParts, formatted];
      const nextValue = appendTrailingComma
        ? `${nextParts.join(', ')}, `
        : nextParts.join(', ');
      onChange(nextValue);
    } else {
      onChange(formatted);
    }
    setBrowseAllMode(false);
    setIsOpen(false);
    onSelectContact?.(contact, formatted);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const handleTogglePicker = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (disabled) return;
    if (isOpen && browseAllMode) {
      setIsOpen(false);
      setBrowseAllMode(false);
      return;
    }
    inputRef.current?.focus();
    setBrowseAllMode(true);
    setHighlightIdx(0);
    setIsOpen(true);
  };

  const activeHoverBg =
    accentVariant === 'emerald'
      ? 'bg-emerald-50 dark:bg-emerald-950/50'
      : 'bg-sky-50 dark:bg-slate-700/80';
  const pickerHoverClass =
    accentVariant === 'emerald'
      ? 'hover:text-emerald-600 dark:hover:text-emerald-400'
      : 'hover:text-[#0F6CBD] dark:hover:text-[#479EF5]';
  const pickerActiveClass =
    accentVariant === 'emerald'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-[#0F6CBD] dark:text-[#479EF5]';

  const portalTarget = wrapperRef.current?.ownerDocument?.body;

  return (
    <div ref={wrapperRef} className={`relative flex min-w-0 items-center ${className}`}>
      <input
        ref={inputRef}
        id={id}
        name={name}
        type={type}
        required={required}
        disabled={disabled}
        autoComplete="off"
        value={value}
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={shouldRenderMenu}
        placeholder={placeholder}
        onFocus={(e) => {
          if (!disabled) {
            if (openOnFocus || query.length >= 1) {
              setHighlightIdx(0);
              setIsOpen(true);
            }
          }
          onFocus?.(e);
        }}
        onBlur={(e) => {
          const nextFocused = e.relatedTarget as Node | null;
          if (
            nextFocused &&
            (wrapperRef.current?.contains(nextFocused) || dropdownRef.current?.contains(nextFocused))
          ) {
            return;
          }
          setIsOpen(false);
          setBrowseAllMode(false);
          onBlur?.(e);
        }}
        onChange={(e) => {
          const next = e.target.value;
          onChange(next);
          setBrowseAllMode(false);
          setHighlightIdx(0);
          const { query: nextQuery } = splitActiveSegment(next, multiple);
          if (nextQuery.length >= 1 || openOnFocus) {
            setIsOpen(true);
          } else {
            setIsOpen(false);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            if (!isOpen) {
              if (dedupedContacts.length > 0) {
                e.preventDefault();
                setBrowseAllMode(query.length === 0);
                setHighlightIdx(0);
                setIsOpen(true);
                return;
              }
            } else if (suggestions.length > 0) {
              e.preventDefault();
              setHighlightIdx((prev) => (prev + 1) % suggestions.length);
              return;
            }
          } else if (e.key === 'ArrowUp' && isOpen && suggestions.length > 0) {
            e.preventDefault();
            setHighlightIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
            return;
          } else if (e.key === 'Enter' && shouldRenderMenu && suggestions.length > 0 && (query.length > 0 || browseAllMode)) {
            const picked = suggestions[highlightIdx] || suggestions[0];
            if (picked) {
              const exactMatchSame =
                !multiple && picked.email.toLowerCase() === value.trim().toLowerCase();
              if (!exactMatchSame) {
                e.preventDefault();
                commitValue(picked);
                return;
              }
            }
          } else if (e.key === 'Tab' && shouldRenderMenu && query.length > 0 && suggestions.length > 0) {
            const picked = suggestions[highlightIdx] || suggestions[0];
            if (picked) {
              e.preventDefault();
              commitValue(picked);
              return;
            }
          } else if (e.key === 'Escape' && isOpen) {
            e.preventDefault();
            e.stopPropagation();
            setIsOpen(false);
            setBrowseAllMode(false);
            return;
          }
          onKeyDown?.(e);
        }}
        className={`w-full min-w-0 ${showPickerButton ? 'pr-7' : ''} ${inputClassName}`}
      />
      {showPickerButton && !disabled && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={handleTogglePicker}
          title={
            dedupedContacts.length > 0
              ? `Scegli dalla rubrica (${dedupedContacts.length})`
              : 'Apri rubrica contatti'
          }
          aria-label="Scegli dalla rubrica contatti"
          className={`absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded transition-colors ${
            isOpen && browseAllMode ? pickerActiveClass : `text-slate-400 ${pickerHoverClass}`
          }`}
        >
          <BookUser className="h-3.5 w-3.5" />
        </button>
      )}
      {shouldRenderMenu &&
        rect &&
        portalTarget &&
        createPortal(
          <div
            ref={dropdownRef}
            role="listbox"
            style={{
              position: 'fixed',
              left: `${rect.left}px`,
              width: `${rect.width}px`,
              ...(rect.top !== undefined ? { top: `${rect.top}px` } : {}),
              ...(rect.bottom !== undefined ? { bottom: `${rect.bottom}px` } : {}),
              maxHeight: `${rect.maxHeight}px`,
              zIndex: 9999,
            }}
            className="zeno-scroll overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-800"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:border-slate-700/80">
              <span>Rubrica &amp; Directory</span>
              <span className="font-mono tabular-nums">{suggestions.length}</span>
            </div>
            {suggestions.length === 0 ? (
              <p className="px-3 py-3 text-center text-xs text-slate-400">
                Nessun contatto trovato in rubrica.
              </p>
            ) : (
              suggestions.map((c, idx) => {
                const isActive = idx === highlightIdx;
                const domain = c.email.includes('@') ? `@${c.email.split('@')[1]}` : '';
                const hasDistinctName =
                  Boolean(c.name?.trim()) &&
                  c.name.trim().toLowerCase() !== c.email.trim().toLowerCase();
                return (
                  <div
                    key={`${c.source || 'c'}-${c.email.toLowerCase()}`}
                    data-contact-option-idx={idx}
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commitValue(c, false);
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                      isActive ? activeHoverBg : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <UserAvatar
                        name={c.name || c.email}
                        email={c.email}
                        photoUrl={c.photoUrl}
                        contacts={dedupedContacts}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {hasDistinctName ? c.name : c.email}
                        </p>
                        {hasDistinctName && (
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {c.email}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {showDomainOption && domain && (
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            commitValue(c, true);
                          }}
                          title={`Inserisci l’intero dominio ${domain}`}
                          className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 hover:border-[#0F6CBD] hover:text-[#0F6CBD] dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-[#479EF5] dark:hover:text-[#479EF5]"
                        >
                          {domain}
                        </button>
                      )}
                      <span className="text-[10px] text-slate-400">
                        {c.source === 'directory' ? 'Directory' : 'Contatti'}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>,
          portalTarget
        )}
    </div>
  );
};
