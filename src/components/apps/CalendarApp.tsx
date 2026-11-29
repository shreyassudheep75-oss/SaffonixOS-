import React, { useState, useEffect, useRef } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';

interface CalendarEvent {
  id: string;
  dateStr: string; // YYYY-MM-DD
  title: string;
  time?: string;
  category: 'work' | 'personal' | 'meeting' | 'urgent';
  notes?: string;
}

const STORAGE_KEY = 'saffonixos_calendar_events_v1';

const CATEGORY_COLORS: Record<string, { bg: string; text: string; dot: string }> = {
  work: { bg: 'bg-blue-500/15', text: 'text-blue-600 dark:text-blue-400', dot: 'bg-blue-500' },
  personal: { bg: 'bg-emerald-500/15', text: 'text-emerald-600 dark:text-emerald-400', dot: 'bg-emerald-500' },
  meeting: { bg: 'bg-amber-500/15', text: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-500' },
  urgent: { bg: 'bg-red-500/15', text: 'text-red-600 dark:text-red-400', dot: 'bg-red-500' },
};

function defaultCalendarEvents(): CalendarEvent[] {
  return [];
}

function loadStoredEvents(): CalendarEvent[] {
  const parsed = safeLocalStorageGet<CalendarEvent[]>(STORAGE_KEY);
  if (Array.isArray(parsed)) return parsed;
  return defaultCalendarEvents();
}

export function CalendarApp() {
  const hadLocalOnMountRef = useRef<boolean>(safeLocalStorageGet(STORAGE_KEY) !== null);
  const hydratedRef = useRef<boolean>(false);
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [events, setEvents] = useState<CalendarEvent[]>(loadStoredEvents);
  const [selectedDateStr, setSelectedDateStr] = useState<string>(
    () => new Date().toISOString().slice(0, 10)
  );

  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventTime, setNewEventTime] = useState('09:00 AM');
  const [newEventQueueCat, setNewEventQueueCat] = useState<'work' | 'personal' | 'meeting' | 'urgent'>('work');
  const [newEventNotes, setNewEventNotes] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readCustomizationIDB<CalendarEvent[]>(STORAGE_KEY).then((idbEvents) => {
      if (cancelled) return;
      if (!hadLocalOnMountRef.current && Array.isArray(idbEvents)) {
        setEvents(idbEvents);
        safeLocalStorageSet(STORAGE_KEY, idbEvents);
      }
      hydratedRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(STORAGE_KEY, events);
    void writeCustomizationIDB(STORAGE_KEY, events);
  }, [events]);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  const handlePrevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const handleToday = () => {
    const now = new Date();
    setCurrentDate(now);
    setSelectedDateStr(now.toISOString().slice(0, 10));
  };

  const handleAddEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEventTitle.trim()) return;
    const newItem: CalendarEvent = {
      id: `ev-${Date.now()}`,
      dateStr: selectedDateStr,
      title: newEventTitle.trim(),
      time: newEventTime.trim() || undefined,
      category: newEventQueueCat,
      notes: newEventNotes.trim() || undefined,
    };
    setEvents((prev) => [...prev, newItem]);
    setNewEventTitle('');
    setNewEventNotes('');
    setIsAdding(false);
  };

  const handleDeleteEvent = (id: string) => {
    setEvents((prev) => prev.filter((ev) => ev.id !== id));
  };

  const selectedDateEvents = events.filter((ev) => ev.dateStr === selectedDateStr);

  const todayStr = new Date().toISOString().slice(0, 10);

  return (
    <div className="h-full flex flex-col @md:flex-row bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 select-none overflow-y-auto @md:overflow-hidden">
      {/* Left Pane: Month Grid */}
      <div className="flex-1 flex flex-col min-h-[280px] @md:min-h-0 border-b @md:border-b-0 @md:border-r border-zinc-200 dark:border-zinc-800 p-3 @sm:p-5 overflow-y-auto">
        {/* Navigation Header */}
        <div className="flex items-center justify-between gap-2 mb-3.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center font-bold shrink-0">
              <CalendarIcon size={15} />
            </div>
            <h2 className="text-sm @sm:text-base font-bold tracking-tight truncate">
              {monthNames[month]} {year}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleToday}
              className="h-8 px-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] transition-colors duration-100 cursor-pointer whitespace-nowrap"
            >
              Today
            </button>
            <button
              type="button"
              onClick={handlePrevMonth}
              title="Previous Month"
              aria-label="Previous Month"
              className="h-8 w-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] transition-colors duration-100 cursor-pointer"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              title="Next Month"
              aria-label="Next Month"
              className="h-8 w-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] transition-colors duration-100 cursor-pointer"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        {/* Day Header Row */}
        <div className="grid grid-cols-7 gap-1 @sm:gap-1.5 text-center text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1.5 shrink-0">
          <span>Sun</span>
          <span>Mon</span>
          <span>Tue</span>
          <span>Wed</span>
          <span>Thu</span>
          <span>Fri</span>
          <span>Sat</span>
        </div>

        {/* Days Grid */}
        <div className="grid grid-cols-7 gap-1 @sm:gap-1.5 flex-1 auto-rows-fr min-h-[200px]">
          {Array.from({ length: firstDayOfMonth }).map((_, i) => (
            <div key={`empty-${i}`} className="min-h-[34px] rounded-[2px] bg-zinc-100/40 dark:bg-zinc-900/20" />
          ))}

          {Array.from({ length: daysInMonth }).map((_, i) => {
            const dayNum = i + 1;
            const monthStr = String(month + 1).padStart(2, '0');
            const dayStr = String(dayNum).padStart(2, '0');
            const dateStr = `${year}-${monthStr}-${dayStr}`;

            const isSelected = dateStr === selectedDateStr;
            const isToday = dateStr === todayStr;
            const dayEvents = events.filter((ev) => ev.dateStr === dateStr);

            return (
              <button
                key={dateStr}
                type="button"
                onClick={() => setSelectedDateStr(dateStr)}
                className={`min-h-[34px] p-1 @sm:p-1.5 border rounded-[2px] flex flex-col items-center justify-between transition-colors duration-100 cursor-pointer relative overflow-hidden ${
                  isSelected
                    ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold'
                    : isToday
                      ? 'border-zinc-400 dark:border-zinc-500 bg-zinc-200/80 dark:bg-zinc-800 font-semibold'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 hover:border-zinc-400 dark:hover:border-zinc-600'
                }`}
              >
                <span className="text-xs font-mono tabular-nums leading-none">{dayNum}</span>
                {dayEvents.length > 0 ? (
                  <div className="flex items-center gap-0.5 mt-1">
                    {dayEvents.slice(0, 3).map((ev, evI) => {
                      const color = CATEGORY_COLORS[ev.category]?.dot || 'bg-amber-500';
                      return <span key={evI} className={`w-1.5 h-1.5 rounded-full ${color}`} />;
                    })}
                  </div>
                ) : (
                  <span className="h-1.5" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Pane: Day Details & Event Planner */}
      <div className="w-full @md:w-72 @lg:w-96 min-h-[200px] @md:min-h-0 flex flex-col bg-white dark:bg-zinc-900 p-3 @sm:p-5 shrink-0">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800 mb-3.5 shrink-0">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-zinc-500">Selected Date</div>
            <div className="text-sm @sm:text-base font-bold font-mono tabular-nums truncate">
              {selectedDateStr}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsAdding((v) => !v)}
            className="h-8 px-3 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1.5 transition-colors duration-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus size={13} />
            <span>Add Event</span>
          </button>
        </div>

        {/* Add Event Form */}
        {isAdding && (
          <form onSubmit={handleAddEvent} className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 rounded-[2px] p-3 mb-3.5 space-y-2.5 text-xs shrink-0">
            <div className="font-semibold text-amber-600 dark:text-amber-400">
              New Event · {selectedDateStr}
            </div>
            <input
              type="text"
              autoFocus
              value={newEventTitle}
              onChange={(e) => setNewEventTitle(e.target.value)}
              placeholder="Event title..."
              className="w-full h-8 px-2.5 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px] focus:outline-none focus:border-amber-500 select-text"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newEventTime}
                onChange={(e) => setNewEventTime(e.target.value)}
                placeholder="Time (e.g. 10:00 AM)"
                className="w-full h-8 px-2.5 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px] focus:outline-none focus:border-amber-500 font-mono text-[11px] select-text"
              />
              <select
                value={newEventQueueCat}
                onChange={(e) => setNewEventQueueCat(e.target.value as CalendarEvent['category'])}
                className="w-full h-8 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px] cursor-pointer"
              >
                <option value="work">Work</option>
                <option value="personal">Personal</option>
                <option value="meeting">Meeting</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
            <textarea
              value={newEventNotes}
              onChange={(e) => setNewEventNotes(e.target.value)}
              placeholder="Notes or description (optional)..."
              rows={2}
              className="w-full p-2.5 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px] resize-none focus:outline-none focus:border-amber-500 select-text"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsAdding(false)}
                className="h-7 px-2.5 border border-zinc-300 dark:border-zinc-700 rounded-[2px] hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-7 px-3 bg-amber-500 hover:bg-amber-400 font-semibold text-zinc-950 rounded-[2px] cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        )}

        {/* Events List */}
        <div className="flex-1 overflow-y-auto space-y-2.5 min-h-0">
          {selectedDateEvents.length === 0 ? (
            <div className="text-center py-8 text-zinc-500 text-xs">
              No events scheduled for this day.
            </div>
          ) : (
            selectedDateEvents.map((ev) => {
              const catStyle = CATEGORY_COLORS[ev.category] || CATEGORY_COLORS.work;
              const categoryLabel = ev.category.charAt(0).toUpperCase() + ev.category.slice(1);
              return (
                <div
                  key={ev.id}
                  className={`p-3 border rounded-[2px] border-zinc-200 dark:border-zinc-800 ${catStyle.bg} flex flex-col gap-1.5`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-xs @sm:text-sm leading-snug">{ev.title}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteEvent(ev.id)}
                      title="Delete event"
                      aria-label="Delete event"
                      className="w-7 h-7 -mr-1 -mt-1 flex items-center justify-center rounded-[2px] text-zinc-500 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                    {ev.time && (
                      <span className="flex items-center gap-1 tabular-nums">
                        <Clock size={11} />
                        {ev.time}
                      </span>
                    )}
                    <span className={`inline-flex items-center gap-1.5 font-sans font-medium ${catStyle.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${catStyle.dot}`} />
                      {categoryLabel}
                    </span>
                  </div>

                  {ev.notes && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-300 pt-1.5 border-t border-zinc-200/60 dark:border-zinc-800/60 leading-relaxed">
                      {ev.notes}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
