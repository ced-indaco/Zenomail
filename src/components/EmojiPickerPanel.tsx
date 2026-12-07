import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  EMOJI_CATALOG,
  loadRecentEmojis,
  recordRecentEmoji,
} from '../lib/chatMedia';

interface EmojiPickerPanelProps {
  onSelectEmoji: (emoji: string) => void;
  maxHeightClass?: string;
}

export const EmojiPickerPanel: React.FC<EmojiPickerPanelProps> = ({
  onSelectEmoji,
  maxHeightClass = 'max-h-60',
}) => {
  const [query, setQuery] = useState('');
  const [activeCatId, setActiveCatId] = useState<string>('all');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());

  const normalizedQuery = query.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (normalizedQuery) {
      return EMOJI_CATALOG.map((grp) => ({
        ...grp,
        items: grp.items.filter(
          (item) =>
            item.emoji.includes(normalizedQuery) ||
            item.keywords.toLowerCase().includes(normalizedQuery) ||
            grp.label.toLowerCase().includes(normalizedQuery)
        ),
      })).filter((grp) => grp.items.length > 0);
    }
    if (activeCatId === 'all') {
      return EMOJI_CATALOG;
    }
    return EMOJI_CATALOG.filter((grp) => grp.id === activeCatId);
  }, [normalizedQuery, activeCatId]);

  const handlePick = (emoji: string) => {
    setRecentEmojis(recordRecentEmoji(emoji));
    onSelectEmoji(emoji);
  };

  return (
    <div className="space-y-2">
      {/* Search Bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cerca emoji (es. grazie, volo, ok...)"
          className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0F6CBD] focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        {query && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            title="Pulisci ricerca"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Category Filter Strip */}
      {!normalizedQuery && (
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setActiveCatId('all')}
            className={`shrink-0 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
              activeCatId === 'all'
                ? 'bg-sky-50 text-[#0F6CBD] dark:bg-sky-950/60 dark:text-[#479EF5]'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Tutte
          </button>
          {EMOJI_CATALOG.map((grp) => (
            <button
              key={grp.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setActiveCatId(grp.id)}
              title={grp.label}
              className={`shrink-0 rounded-md px-2 py-1 text-xs transition-colors ${
                activeCatId === grp.id
                  ? 'bg-sky-50 text-[#0F6CBD] ring-1 ring-[#0F6CBD]/30 dark:bg-sky-950/60 dark:text-[#479EF5]'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {grp.icon}
            </button>
          ))}
        </div>
      )}

      {/* Emoji Scroll List */}
      <div className={`zeno-scroll space-y-2.5 overflow-y-auto pr-0.5 ${maxHeightClass}`}>
        {!normalizedQuery && activeCatId === 'all' && recentEmojis.length > 0 && (
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Usate di recente
            </p>
            <div className="mt-1 grid grid-cols-6 gap-1">
              {recentEmojis.map((em) => (
                <button
                  key={`recent-${em}`}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handlePick(em)}
                  className="flex h-8 items-center justify-center rounded-md text-lg transition-transform hover:scale-110 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        )}

        {filteredGroups.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400">
            Nessuna emoji trovata per “{query.trim()}”.
          </p>
        ) : (
          filteredGroups.map((grp) => (
            <div key={grp.id}>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {grp.label}
              </p>
              <div className="mt-1 grid grid-cols-6 gap-1">
                {grp.items.map((item, idx) => (
                  <button
                    key={`${grp.id}-${item.emoji}-${idx}`}
                    type="button"
                    title={item.keywords.split(' ').slice(0, 3).join(', ')}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handlePick(item.emoji)}
                    className="flex h-8 items-center justify-center rounded-md text-lg transition-transform hover:scale-110 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {item.emoji}
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
