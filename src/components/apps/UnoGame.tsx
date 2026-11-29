import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  Ban,
  Check,
  Eye,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';

type UnoColor = 'red' | 'blue' | 'green' | 'yellow';
type UnoCardColor = UnoColor | 'wild';
type UnoValue =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'skip'
  | 'reverse'
  | 'draw2'
  | 'wild'
  | 'wild4';

interface UnoCard {
  id: string;
  color: UnoCardColor;
  value: UnoValue;
}

interface DiscardEntry {
  card: UnoCard;
  angle: number;
  dx: number;
  dy: number;
}

interface UnoPlayer {
  id: string;
  name: string;
  isHuman: boolean;
  hand: UnoCard[];
  calledUno: boolean;
}

type UnoStatus = 'TITLE' | 'PLAYING' | 'PAUSED' | 'GAME_OVER';

interface UnoGameProps {
  isFocused: boolean;
  muted: boolean;
  playBeep: (freq?: number, duration?: number, type?: OscillatorType) => void;
}

const UNO_WINS_KEY = 'saffonixos_uno_wins_v1';
const UNO_BEST_KEY = 'saffonixos_uno_best_v1';

const COLORS: UnoColor[] = ['red', 'blue', 'green', 'yellow'];
const PRESET_PLAYER_COUNTS = [2, 4, 6, 8, 12];

const BOT_CALLSIGNS = [
  'Nova',
  'Pulse',
  'Apex',
  'Saffron',
  'Velo',
  'Echo',
  'Koda',
  'Lyra',
  'Orion',
  'Rift',
  'Zed',
  'Cinder',
  'Atlas',
  'Sol',
  'Quill',
  'Flux',
];

const CARD_THEME: Record<
  UnoColor,
  { hex: string; darkHex: string; label: string; badge: string; textOnFace: string }
> = {
  red: {
    hex: '#D72600',
    darkHex: '#9E1B00',
    label: 'Red',
    badge: 'bg-[#D72600] text-white border-red-300',
    textOnFace: 'text-[#D72600]',
  },
  blue: {
    hex: '#0956BF',
    darkHex: '#063C87',
    label: 'Blue',
    badge: 'bg-[#0956BF] text-white border-blue-300',
    textOnFace: 'text-[#0956BF]',
  },
  green: {
    hex: '#2F9311',
    darkHex: '#1E6409',
    label: 'Green',
    badge: 'bg-[#2F9311] text-white border-emerald-300',
    textOnFace: 'text-[#2F9311]',
  },
  yellow: {
    hex: '#E6BD00',
    darkHex: '#B69300',
    label: 'Yellow',
    badge: 'bg-[#E6BD00] text-zinc-950 border-amber-200',
    textOnFace: 'text-[#C89D00]',
  },
};

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function createScaledUnoDeck(totalPlayers: number): UnoCard[] {
  // Real-life big-table scaling: add extra 108-card decks so unlimited players never starve for cards
  const deckCopies = Math.max(1, Math.ceil((totalPlayers * 10) / 108));
  const deck: UnoCard[] = [];
  let seq = 0;

  for (let copyIdx = 0; copyIdx < deckCopies; copyIdx++) {
    for (const color of COLORS) {
      deck.push({ id: `c-${seq++}`, color, value: '0' });
      const doubled: UnoValue[] = [
        '1',
        '2',
        '3',
        '4',
        '5',
        '6',
        '7',
        '8',
        '9',
        'skip',
        'reverse',
        'draw2',
      ];
      for (const val of doubled) {
        deck.push({ id: `c-${seq++}`, color, value: val });
        deck.push({ id: `c-${seq++}`, color, value: val });
      }
    }
    for (let i = 0; i < 4; i++) {
      deck.push({ id: `c-${seq++}`, color: 'wild', value: 'wild' });
      deck.push({ id: `c-${seq++}`, color: 'wild', value: 'wild4' });
    }
  }

  return shuffleArray(deck);
}

function formatCardCorner(value: UnoValue): string {
  switch (value) {
    case 'skip':
      return '⊘';
    case 'reverse':
      return '⇄';
    case 'draw2':
      return '+2';
    case 'wild':
      return 'W';
    case 'wild4':
      return '+4';
    default:
      return value;
  }
}

function getCardPoints(card: UnoCard): number {
  if (card.value === 'wild' || card.value === 'wild4') return 50;
  if (card.value === 'skip' || card.value === 'reverse' || card.value === 'draw2') return 20;
  return Number(card.value) || 0;
}

function canPlayCard(
  card: UnoCard,
  topCard: UnoCard,
  activeColor: UnoColor,
  pendingDrawCount: number,
  stackDrawCards: boolean
): boolean {
  if (pendingDrawCount > 0) {
    if (!stackDrawCards) return false;
    if (topCard.value === 'draw2') {
      return card.value === 'draw2' || card.value === 'wild4';
    }
    if (topCard.value === 'wild4') {
      return card.value === 'wild4';
    }
    return false;
  }
  if (card.color === 'wild') return true;
  if (card.color === activeColor) return true;
  if (card.value === topCard.value) return true;
  return false;
}

function getBotName(botIndex: number): string {
  const base = BOT_CALLSIGNS[botIndex % BOT_CALLSIGNS.length];
  const round = Math.floor(botIndex / BOT_CALLSIGNS.length);
  return round === 0 ? `Bot ${base}` : `Bot ${base} ${round + 1}`;
}

function loadStoredNumber(key: string): number {
  const val = safeLocalStorageGet<number>(key);
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : 0;
}

function saveStoredNumber(key: string, val: number) {
  safeLocalStorageSet(key, val);
  void writeCustomizationIDB(key, val);
}

function randomDiscardTransform(): { angle: number; dx: number; dy: number } {
  return {
    angle: Number(((Math.random() - 0.5) * 24).toFixed(1)),
    dx: Math.round((Math.random() - 0.5) * 10),
    dy: Math.round((Math.random() - 0.5) * 8),
  };
}

function sortHandCards(hand: UnoCard[]): UnoCard[] {
  const colorOrder: Record<UnoCardColor, number> = {
    red: 0,
    blue: 1,
    green: 2,
    yellow: 3,
    wild: 4,
  };
  const valOrder: Record<UnoValue, number> = {
    '0': 0,
    '1': 1,
    '2': 2,
    '3': 3,
    '4': 4,
    '5': 5,
    '6': 6,
    '7': 7,
    '8': 8,
    '9': 9,
    skip: 10,
    reverse: 11,
    draw2: 12,
    wild: 13,
    wild4: 14,
  };
  return hand.slice().sort((a, b) => {
    if (colorOrder[a.color] !== colorOrder[b.color]) {
      return colorOrder[a.color] - colorOrder[b.color];
    }
    return valOrder[a.value] - valOrder[b.value];
  });
}

function RealUnoCardFace({
  card,
  size = 'md',
  playable = false,
  dimmed = false,
  disabled = false,
  onClick,
  style,
  className = '',
}: {
  card: UnoCard;
  size?: 'md' | 'lg';
  playable?: boolean;
  dimmed?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
  className?: string;
}) {
  const theme = card.color === 'wild' ? null : CARD_THEME[card.color];
  const isWild = theme === null;
  const corner = formatCardCorner(card.value);
  const underlineDigit = card.value === '6' || card.value === '9';

  const dimensions =
    size === 'lg'
      ? 'w-[66px] h-[98px] @sm:w-[88px] @sm:h-[130px]'
      : 'w-[56px] h-[84px] @sm:w-[74px] @sm:h-[112px]';

  const renderCenterArtwork = () => {
    if (card.value === 'skip') {
      return (
        <Ban
          size={size === 'lg' ? 34 : 28}
          strokeWidth={2.8}
          className={theme ? theme.textOnFace : 'text-zinc-900'}
        />
      );
    }
    if (card.value === 'reverse') {
      return (
        <ArrowLeftRight
          size={size === 'lg' ? 32 : 26}
          strokeWidth={2.7}
          className={theme ? theme.textOnFace : 'text-zinc-900'}
        />
      );
    }
    if (card.value === 'draw2') {
      return (
        <div className="relative w-8 h-9 flex items-center justify-center">
          <div
            style={{ backgroundColor: theme?.hex ?? '#D72600' }}
            className="w-5 h-7 rounded-[2px] border border-white shadow -rotate-12 -translate-x-1 translate-y-0.5"
          />
          <div
            style={{ backgroundColor: theme?.hex ?? '#D72600' }}
            className="w-5 h-7 rounded-[2px] border border-white shadow rotate-6 translate-x-1 -translate-y-0.5"
          />
        </div>
      );
    }
    if (card.value === 'wild') {
      return (
        <div className="w-10 h-12 rounded-full grid grid-cols-2 grid-rows-2 overflow-hidden border-2 border-white shadow-inner">
          <div className="bg-[#D72600]" />
          <div className="bg-[#0956BF]" />
          <div className="bg-[#E6BD00]" />
          <div className="bg-[#2F9311]" />
        </div>
      );
    }
    if (card.value === 'wild4') {
      return (
        <div className="relative w-11 h-11 flex items-center justify-center">
          <div className="absolute w-4 h-6 rounded-[2px] bg-[#D72600] border border-white shadow -translate-x-2 -translate-y-1 -rotate-12" />
          <div className="absolute w-4 h-6 rounded-[2px] bg-[#0956BF] border border-white shadow translate-x-1 -translate-y-1.5 rotate-6" />
          <div className="absolute w-4 h-6 rounded-[2px] bg-[#E6BD00] border border-white shadow -translate-x-0.5 translate-y-1 -rotate-3" />
          <div className="absolute w-4 h-6 rounded-[2px] bg-[#2F9311] border border-white shadow translate-x-2 translate-y-1 rotate-12" />
        </div>
      );
    }

    return (
      <span
        className={`font-black italic tracking-tighter leading-none ${
          size === 'lg' ? 'text-[34px]' : 'text-[28px]'
        } ${theme ? theme.textOnFace : 'text-zinc-900'} ${
          underlineDigit ? 'underline decoration-2 underline-offset-2' : ''
        }`}
      >
        {corner}
      </span>
    );
  };

  return (
    <button
      type="button"
      disabled={disabled || !onClick}
      onClick={onClick}
      style={{
        ...style,
      }}
      className={`relative ${dimensions} p-[3px] bg-white rounded-[8px] shadow-[0_6px_16px_rgba(0,0,0,0.45)] shrink-0 select-none transition-transform duration-150 ${
        playable
          ? 'cursor-pointer ring-2 ring-amber-300 shadow-[0_10px_22px_rgba(251,191,36,0.35)] hover:-translate-y-4 hover:rotate-0 hover:z-30'
          : dimmed
            ? 'opacity-55 brightness-75 cursor-not-allowed'
            : onClick
              ? 'cursor-default'
              : 'cursor-default'
      } ${className}`}
    >
      <div
        style={{
          background: isWild
            ? 'linear-gradient(155deg, #27272a 0%, #09090b 100%)'
            : `linear-gradient(155deg, ${theme?.hex} 0%, ${theme?.darkHex} 100%)`,
        }}
        className="w-full h-full rounded-[5px] relative overflow-hidden flex items-center justify-center border border-black/15"
      >
        {/* Top-left corner index */}
        <span
          className={`absolute top-1 left-1.5 text-[11px] @sm:text-xs font-black italic text-white leading-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)] ${
            underlineDigit ? 'underline' : ''
          }`}
        >
          {corner}
        </span>

        {/* Classic tilted cardstock oval medallion */}
        <div
          className={`w-[78%] h-[68%] rounded-full flex items-center justify-center -rotate-[22deg] shadow-inner ${
            isWild
              ? 'bg-zinc-950/90 border-2 border-white/80'
              : 'bg-white/95 border border-white'
          }`}
        >
          <div className="rotate-[22deg] flex items-center justify-center">
            {renderCenterArtwork()}
          </div>
        </div>

        {/* Bottom-right rotated corner index */}
        <span
          className={`absolute bottom-1 right-1.5 text-[11px] @sm:text-xs font-black italic text-white leading-none rotate-180 drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)] ${
            underlineDigit ? 'underline' : ''
          }`}
        >
          {corner}
        </span>
      </div>
    </button>
  );
}

export function UnoGame({ isFocused, muted, playBeep }: UnoGameProps) {
  const [status, setStatus] = useState<UnoStatus>('TITLE');
  const [totalPlayersInput, setTotalPlayersInput] = useState<string>('4');
  const [humanPlayersCount, setHumanPlayersCount] = useState<number>(1);
  const [stackDrawRule, setStackDrawRule] = useState<boolean>(true);
  const [drawUntilPlayable, setDrawUntilPlayable] = useState<boolean>(false);

  const [players, setPlayers] = useState<UnoPlayer[]>([]);
  const [drawPile, setDrawPile] = useState<UnoCard[]>([]);
  const [discardPile, setDiscardPile] = useState<DiscardEntry[]>([]);
  const [activeColor, setActiveColor] = useState<UnoColor>('red');
  const [direction, setDirection] = useState<1 | -1>(1);
  const [currentTurn, setCurrentTurn] = useState<number>(0);
  const [pendingDrawCount, setPendingDrawCount] = useState<number>(0);
  const [pendingWildCard, setPendingWildCard] = useState<UnoCard | null>(null);
  const [drawnPlayableId, setDrawnPlayableId] = useState<string | null>(null);
  const [privacyGateForTurn, setPrivacyGateForTurn] = useState<number | null>(null);
  const [actionLog, setActionLog] = useState<string>('Set player count and deal cards to begin.');
  const [winnerName, setWinnerName] = useState<string>('');
  const [roundPoints, setRoundPoints] = useState<number>(0);
  const [unoWins, setUnoWins] = useState<number>(() => loadStoredNumber(UNO_WINS_KEY));
  const [unoBest, setUnoBest] = useState<number>(() => loadStoredNumber(UNO_BEST_KEY));

  const audioCtxRef = useRef<AudioContext | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const playBeepRef = useRef(playBeep);
  playBeepRef.current = playBeep;

  const unoWinsRef = useRef(unoWins);
  unoWinsRef.current = unoWins;
  const unoBestRef = useRef(unoBest);
  unoBestRef.current = unoBest;

  // Hydrate persisted stats once on mount
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      readCustomizationIDB<number>(UNO_WINS_KEY),
      readCustomizationIDB<number>(UNO_BEST_KEY),
    ]).then(([w, b]) => {
      if (cancelled) return;
      if (typeof w === 'number' && Number.isFinite(w) && w > unoWinsRef.current) {
        setUnoWins(w);
        safeLocalStorageSet(UNO_WINS_KEY, w);
      }
      if (typeof b === 'number' && Number.isFinite(b) && b > unoBestRef.current) {
        setUnoBest(b);
        safeLocalStorageSet(UNO_BEST_KEY, b);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Tactile cardstock audio synthesis (card snap, slide draw, riffle shuffle)
  const playCardSound = useCallback((kind: 'snap' | 'draw' | 'shuffle' | 'uno' | 'win') => {
    if (mutedRef.current) return;
    try {
      if (!audioCtxRef.current) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtxRef.current = new AudioCtor();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();

      if (kind === 'snap' || kind === 'draw' || kind === 'shuffle') {
        const bursts = kind === 'shuffle' ? 5 : 1;
        for (let b = 0; b < bursts; b++) {
          const startAt = ctx.currentTime + b * 0.038;
          const dur = kind === 'draw' ? 0.055 : 0.038;
          const bufferSize = Math.floor(ctx.sampleRate * dur);
          const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
          const data = buffer.getChannelData(0);
          for (let i = 0; i < bufferSize; i++) {
            const env = Math.pow(1 - i / bufferSize, 2.2);
            data[i] = (Math.random() * 2 - 1) * env;
          }
          const src = ctx.createBufferSource();
          src.buffer = buffer;

          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = kind === 'draw' ? 1450 : 2100;
          filter.Q.value = 1.4;

          const gain = ctx.createGain();
          gain.gain.setValueAtTime(kind === 'shuffle' ? 0.14 : 0.19, startAt);
          gain.gain.exponentialRampToValueAtTime(0.001, startAt + dur);

          src.connect(filter);
          filter.connect(gain);
          gain.connect(ctx.destination);
          src.start(startAt);
        }
        return;
      }

      if (kind === 'uno') {
        playBeepRef.current(880, 0.12, 'triangle');
        return;
      }
      if (kind === 'win') {
        playBeepRef.current(784, 0.16, 'triangle');
      }
    } catch {
      // ignore audio errors
    }
  }, []);

  const parsedPlayerCount = useMemo(() => {
    const n = Number.parseInt(totalPlayersInput, 10);
    return Number.isFinite(n) && n >= 2 ? n : 2;
  }, [totalPlayersInput]);

  const topEntry = discardPile[discardPile.length - 1] ?? null;
  const topDiscard = topEntry?.card ?? null;

  const drawFromDeck = useCallback(
    (
      count: number,
      currentDraw: UnoCard[],
      currentDiscard: DiscardEntry[]
    ): { drawn: UnoCard[]; nextDraw: UnoCard[]; nextDiscard: DiscardEntry[] } => {
      let pool = [...currentDraw];
      let disc = [...currentDiscard];
      const drawn: UnoCard[] = [];

      for (let i = 0; i < count; i++) {
        if (pool.length === 0) {
          if (disc.length > 1) {
            const top = disc[disc.length - 1];
            pool = shuffleArray(disc.slice(0, disc.length - 1).map((d) => d.card));
            disc = [top];
          } else {
            // Dynamically open a fresh physical deck if a huge unlimited-player table exhausts cards
            pool = createScaledUnoDeck(2);
          }
        }
        const nextCard = pool.pop();
        if (nextCard) drawn.push(nextCard);
      }

      return { drawn, nextDraw: pool, nextDiscard: disc };
    },
    []
  );

  const startNewGame = useCallback(
    (countOverride?: number, humansOverride?: number) => {
      const totalPlayers = Math.max(2, countOverride ?? parsedPlayerCount);
      const humans = Math.max(1, Math.min(totalPlayers, humansOverride ?? humanPlayersCount));
      const deck = createScaledUnoDeck(totalPlayers);

      const seated: UnoPlayer[] = [];
      let cursor = 0;
      for (let i = 0; i < totalPlayers; i++) {
        const isHuman = i < humans;
        const name = isHuman
          ? humans === 1
            ? 'You'
            : `Player ${i + 1}`
          : getBotName(i - humans);
        seated.push({
          id: `p-${i}`,
          name,
          isHuman,
          hand: deck.slice(cursor, cursor + 7),
          calledUno: false,
        });
        cursor += 7;
      }

      let starterIdx = cursor;
      while (starterIdx < deck.length && deck[starterIdx].color === 'wild') {
        starterIdx++;
      }
      if (starterIdx >= deck.length) starterIdx = cursor;

      const starterCard = deck[starterIdx];
      const remainingDeck = deck.filter((_, i) => i >= cursor && i !== starterIdx);
      const initialColor: UnoColor =
        starterCard.color === 'wild' ? 'red' : starterCard.color;

      setPlayers(seated);
      setDrawPile(remainingDeck);
      setDiscardPile([{ card: starterCard, angle: 0, dx: 0, dy: 0 }]);
      setActiveColor(initialColor);
      setDirection(1);
      setCurrentTurn(0);
      setPendingDrawCount(0);
      setPendingWildCard(null);
      setDrawnPlayableId(null);
      setPrivacyGateForTurn(humans > 1 ? 0 : null);
      setWinnerName('');
      setRoundPoints(0);
      setActionLog(
        `Dealt ${totalPlayers} players (${Math.max(1, Math.ceil((totalPlayers * 10) / 108))} deck${
          totalPlayers * 10 > 108 ? 's' : ''
        }). Match ${CARD_THEME[initialColor].label} or ${formatCardCorner(starterCard.value)}.`
      );
      setStatus('PLAYING');
      playCardSound('shuffle');
    },
    [humanPlayersCount, parsedPlayerCount, playCardSound]
  );

  const finishRound = useCallback(
    (winner: UnoPlayer, finalPlayers: UnoPlayer[]) => {
      const pts = finalPlayers
        .filter((p) => p.id !== winner.id)
        .reduce(
          (acc, p) => acc + p.hand.reduce((sum, c) => sum + getCardPoints(c), 0),
          0
        );
      setWinnerName(winner.name);
      setRoundPoints(pts);
      setStatus('GAME_OVER');
      setPrivacyGateForTurn(null);
      if (winner.isHuman) {
        setUnoWins((prev) => {
          const next = prev + 1;
          saveStoredNumber(UNO_WINS_KEY, next);
          return next;
        });
        setUnoBest((prev) => {
          const next = Math.max(prev, pts);
          saveStoredNumber(UNO_BEST_KEY, next);
          return next;
        });
        setActionLog(`${winner.name} won the table for +${pts} pts!`);
        playCardSound('win');
      } else {
        setActionLog(`${winner.name} cleared all cards (+${pts} pts).`);
        playBeepRef.current(220, 0.2, 'sawtooth');
      }
    },
    [playCardSound]
  );

  const advanceTurnWithGate = useCallback(
    (nextIdx: number, nextPlayers: UnoPlayer[], activeHumanCount: number) => {
      setCurrentTurn(nextIdx);
      const nextP = nextPlayers[nextIdx];
      if (activeHumanCount > 1 && nextP?.isHuman) {
        setPrivacyGateForTurn(nextIdx);
      } else {
        setPrivacyGateForTurn(null);
      }
    },
    []
  );

  const commitCardPlay = useCallback(
    (
      playerIdx: number,
      card: UnoCard,
      chosenWildColor?: UnoColor,
      overrideHand?: UnoCard[],
      overrideDrawPile?: UnoCard[],
      overrideDiscard?: DiscardEntry[]
    ) => {
      const player = players[playerIdx];
      if (!player) return;

      const sourceHand = overrideHand ?? player.hand;
      const nextHand = sourceHand.filter((c) => c.id !== card.id);
      const nextColor: UnoColor =
        card.color === 'wild' ? chosenWildColor ?? 'red' : card.color;

      let nextDirection = direction;
      let step = 1;
      let addedPenalty = 0;

      if (card.value === 'reverse') {
        if (players.length === 2) {
          step = 2;
        } else {
          nextDirection = (direction * -1) as 1 | -1;
        }
      } else if (card.value === 'skip') {
        step = 2;
      } else if (card.value === 'draw2') {
        addedPenalty = 2;
      } else if (card.value === 'wild4') {
        addedPenalty = 4;
      }

      const nextDrawPool = overrideDrawPile ?? drawPile;
      const baseDiscard = overrideDiscard ?? discardPile;
      const nextDiscard: DiscardEntry[] = [
        ...baseDiscard,
        { card, ...randomDiscardTransform() },
      ];

      let nextPendingDraw = pendingDrawCount;
      let nextDraw = nextDrawPool;
      let finalDiscard = nextDiscard;
      let immediateVictimDrawn: UnoCard[] = [];
      let victimIdx = -1;

      if (addedPenalty > 0) {
        if (stackDrawRule) {
          nextPendingDraw = pendingDrawCount + addedPenalty;
          step = 1; // Next player must stack or draw the accumulated stack
        } else {
          victimIdx =
            (((playerIdx + nextDirection) % players.length) + players.length) %
            players.length;
          const res = drawFromDeck(addedPenalty, nextDraw, finalDiscard);
          immediateVictimDrawn = res.drawn;
          nextDraw = res.nextDraw;
          finalDiscard = res.nextDiscard;
          nextPendingDraw = 0;
          step = 2;
        }
      }

      // Real-life UNO call rule: bots sometimes forget (~30% chance) so you can catch them!
      let finalCalledUno = nextHand.length === 1 ? player.calledUno : false;
      if (nextHand.length === 1 && !player.isHuman && Math.random() < 0.7) {
        finalCalledUno = true;
      }

      const updatedPlayers = players.map((p, idx) => {
        if (idx === playerIdx) {
          return {
            ...p,
            hand: nextHand,
            calledUno: finalCalledUno,
          };
        }
        if (idx === victimIdx && immediateVictimDrawn.length > 0) {
          return {
            ...p,
            hand: [...p.hand, ...immediateVictimDrawn],
            calledUno: false,
          };
        }
        return p;
      });

      setPlayers(updatedPlayers);
      setDrawPile(nextDraw);
      setDiscardPile(finalDiscard);
      setActiveColor(nextColor);
      setDirection(nextDirection);
      setPendingDrawCount(nextPendingDraw);
      setDrawnPlayableId(null);
      setPendingWildCard(null);

      playCardSound(finalCalledUno ? 'uno' : 'snap');

      if (nextHand.length === 0) {
        finishRound(updatedPlayers[playerIdx], updatedPlayers);
        return;
      }

      const cardLabel =
        card.color === 'wild'
          ? `${card.value === 'wild4' ? 'Wild +4' : 'Wild'} → ${CARD_THEME[nextColor].label}`
          : `${CARD_THEME[card.color].label} ${formatCardCorner(card.value)}`;

      const stackNote =
        addedPenalty > 0 && stackDrawRule
          ? ` (Stack at +${nextPendingDraw}!)`
          : victimIdx >= 0
            ? ` (${updatedPlayers[victimIdx].name} draws ${addedPenalty})`
            : '';

      setActionLog(`${player.name} played ${cardLabel}${stackNote}`);

      const nextTurnIdx =
        (((playerIdx + nextDirection * step) % updatedPlayers.length) +
          updatedPlayers.length) %
        updatedPlayers.length;
      const activeHumans = updatedPlayers.filter((p) => p.isHuman).length;
      advanceTurnWithGate(nextTurnIdx, updatedPlayers, activeHumans);
    },
    [
      advanceTurnWithGate,
      direction,
      discardPile,
      drawFromDeck,
      drawPile,
      finishRound,
      pendingDrawCount,
      playCardSound,
      players,
      stackDrawRule,
    ]
  );

  const handleAcceptDraw = useCallback(
    (playerIdx: number) => {
      const player = players[playerIdx];
      if (!player || !topDiscard) return;

      // If forced to draw a penalty stack (+2/+4/+6...)
      if (pendingDrawCount > 0) {
        const res = drawFromDeck(pendingDrawCount, drawPile, discardPile);
        const updatedPlayers = players.map((p, idx) =>
          idx === playerIdx
            ? { ...p, hand: [...p.hand, ...res.drawn], calledUno: false }
            : p
        );
        setPlayers(updatedPlayers);
        setDrawPile(res.nextDraw);
        setDiscardPile(res.nextDiscard);
        setPendingDrawCount(0);
        playCardSound('draw');
        setActionLog(`${player.name} picked up +${pendingDrawCount} cards.`);
        const nextTurnIdx =
          (((playerIdx + direction) % updatedPlayers.length) + updatedPlayers.length) %
          updatedPlayers.length;
        const activeHumans = updatedPlayers.filter((p) => p.isHuman).length;
        advanceTurnWithGate(nextTurnIdx, updatedPlayers, activeHumans);
        return;
      }

      if (drawUntilPlayable) {
        let pool = drawPile;
        let disc = discardPile;
        const newlyDrawn: UnoCard[] = [];
        let foundPlayable: UnoCard | null = null;
        for (let guard = 0; guard < 24; guard++) {
          const res = drawFromDeck(1, pool, disc);
          pool = res.nextDraw;
          disc = res.nextDiscard;
          if (res.drawn.length === 0) break;
          const card = res.drawn[0];
          newlyDrawn.push(card);
          if (canPlayCard(card, topDiscard, activeColor, 0, stackDrawRule)) {
            foundPlayable = card;
            break;
          }
        }
        const updatedPlayers = players.map((p, idx) =>
          idx === playerIdx
            ? { ...p, hand: [...p.hand, ...newlyDrawn], calledUno: false }
            : p
        );
        setPlayers(updatedPlayers);
        setDrawPile(pool);
        setDiscardPile(disc);
        playCardSound('draw');

        if (foundPlayable && player.isHuman) {
          setDrawnPlayableId(foundPlayable.id);
          setActionLog(
            `Drew ${newlyDrawn.length} card${newlyDrawn.length > 1 ? 's' : ''} — found playable card!`
          );
        } else if (foundPlayable && !player.isHuman) {
          const wildColor: UnoColor | undefined =
            foundPlayable.color === 'wild'
              ? COLORS[Math.floor(Math.random() * 4)]
              : undefined;
          commitCardPlay(
            playerIdx,
            foundPlayable,
            wildColor,
            [...player.hand, ...newlyDrawn],
            pool,
            disc
          );
        } else {
          const nextTurnIdx =
            (((playerIdx + direction) % updatedPlayers.length) + updatedPlayers.length) %
            updatedPlayers.length;
          const activeHumans = updatedPlayers.filter((p) => p.isHuman).length;
          advanceTurnWithGate(nextTurnIdx, updatedPlayers, activeHumans);
        }
        return;
      }

      // Standard single-card draw
      const res = drawFromDeck(1, drawPile, discardPile);
      if (res.drawn.length === 0) {
        const nextTurnIdx =
          (((playerIdx + direction) % players.length) + players.length) % players.length;
        const activeHumans = players.filter((p) => p.isHuman).length;
        advanceTurnWithGate(nextTurnIdx, players, activeHumans);
        return;
      }
      const drawnCard = res.drawn[0];
      const nextHand = [...player.hand, drawnCard];
      const updatedPlayers = players.map((p, idx) =>
        idx === playerIdx ? { ...p, hand: nextHand, calledUno: false } : p
      );
      setPlayers(updatedPlayers);
      setDrawPile(res.nextDraw);
      setDiscardPile(res.nextDiscard);
      playCardSound('draw');

      if (canPlayCard(drawnCard, topDiscard, activeColor, 0, stackDrawRule)) {
        if (player.isHuman) {
          setDrawnPlayableId(drawnCard.id);
          setActionLog('Drew a playable card — play it or pass!');
        } else {
          const wildColor: UnoColor | undefined =
            drawnCard.color === 'wild'
              ? COLORS[Math.floor(Math.random() * 4)]
              : undefined;
          commitCardPlay(playerIdx, drawnCard, wildColor, nextHand, res.nextDraw, res.nextDiscard);
        }
      } else {
        setActionLog(`${player.name} drew 1 card.`);
        const nextTurnIdx =
          (((playerIdx + direction) % updatedPlayers.length) + updatedPlayers.length) %
          updatedPlayers.length;
        const activeHumans = updatedPlayers.filter((p) => p.isHuman).length;
        advanceTurnWithGate(nextTurnIdx, updatedPlayers, activeHumans);
      }
    },
    [
      activeColor,
      advanceTurnWithGate,
      commitCardPlay,
      direction,
      discardPile,
      drawFromDeck,
      drawPile,
      drawUntilPlayable,
      pendingDrawCount,
      playCardSound,
      players,
      stackDrawRule,
      topDiscard,
    ]
  );

  const handleCatchUno = (targetPlayerIdx: number) => {
    const target = players[targetPlayerIdx];
    if (!target || target.hand.length !== 1 || target.calledUno) return;
    const res = drawFromDeck(2, drawPile, discardPile);
    setPlayers((prev) =>
      prev.map((p, idx) =>
        idx === targetPlayerIdx
          ? { ...p, hand: [...p.hand, ...res.drawn], calledUno: false }
          : p
      )
    );
    setDrawPile(res.nextDraw);
    setDiscardPile(res.nextDiscard);
    playCardSound('draw');
    setActionLog(`Caught ${target.name} without UNO! +2 penalty cards.`);
  };

  // Bot turn automation (fast natural pacing scaled slightly when large table)
  useEffect(() => {
    if (status !== 'PLAYING' || !topDiscard || players.length === 0) return;
    const activePlayer = players[currentTurn];
    if (!activePlayer || activePlayer.isHuman) return;

    const delayMs = players.length > 8 ? 380 : 620;
    const timer = window.setTimeout(() => {
      const playable = activePlayer.hand.filter((c) =>
        canPlayCard(c, topDiscard, activeColor, pendingDrawCount, stackDrawRule)
      );

      if (playable.length > 0) {
        const sorted = playable.slice().sort((a, b) => {
          const aWild = a.color === 'wild' ? 1 : 0;
          const bWild = b.color === 'wild' ? 1 : 0;
          if (aWild !== bWild) return aWild - bWild;
          return getCardPoints(b) - getCardPoints(a);
        });
        const chosen = sorted[0];
        const remaining = activePlayer.hand.filter((c) => c.id !== chosen.id);
        let chosenColor: UnoColor | undefined;
        if (chosen.color === 'wild') {
          const counts: Record<UnoColor, number> = { red: 0, blue: 0, green: 0, yellow: 0 };
          for (const c of remaining) {
            if (c.color !== 'wild') counts[c.color]++;
          }
          chosenColor = COLORS.slice().sort((a, b) => counts[b] - counts[a])[0] ?? 'red';
        }
        commitCardPlay(currentTurn, chosen, chosenColor);
      } else {
        handleAcceptDraw(currentTurn);
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    status,
    currentTurn,
    players,
    topDiscard,
    activeColor,
    pendingDrawCount,
    stackDrawRule,
    commitCardPlay,
    handleAcceptDraw,
  ]);

  const activePlayer = players[currentTurn] ?? null;
  const viewingHumanIdx = useMemo(() => {
    if (activePlayer?.isHuman) return currentTurn;
    const firstHuman = players.findIndex((p) => p.isHuman);
    return firstHuman >= 0 ? firstHuman : 0;
  }, [activePlayer, currentTurn, players]);
  const viewingPlayer = players[viewingHumanIdx] ?? null;
  const otherSeats = useMemo(
    () =>
      players
        .map((p, idx) => ({ player: p, idx }))
        .filter((entry) => entry.idx !== viewingHumanIdx),
    [players, viewingHumanIdx]
  );

  const isViewingPlayersTurn =
    status === 'PLAYING' &&
    currentTurn === viewingHumanIdx &&
    Boolean(viewingPlayer?.isHuman) &&
    privacyGateForTurn === null;

  const canCallUno =
    Boolean(viewingPlayer?.isHuman) &&
    Boolean(viewingPlayer && viewingPlayer.hand.length <= 2 && !viewingPlayer.calledUno) &&
    status === 'PLAYING';

  // Keyboard shortcuts
  useEffect(() => {
    if (!isFocused || status !== 'PLAYING') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'p' || e.key === 'P') {
        setStatus((s) => (s === 'PLAYING' ? 'PAUSED' : s));
      } else if ((e.key === 'd' || e.key === 'D') && isViewingPlayersTurn && !drawnPlayableId) {
        handleAcceptDraw(viewingHumanIdx);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawnPlayableId, handleAcceptDraw, isFocused, isViewingPlayersTurn, status, viewingHumanIdx]);

  const uncalledUnoTargets = useMemo(
    () =>
      players
        .map((p, idx) => ({ p, idx }))
        .filter(({ p, idx }) => idx !== viewingHumanIdx && p.hand.length === 1 && !p.calledUno),
    [players, viewingHumanIdx]
  );

  const visibleDiscardStack = useMemo(() => discardPile.slice(-5), [discardPile]);

  return (
    <div
      style={{
        background:
          'radial-gradient(circle at 50% 42%, #134e3a 0%, #0a2a21 62%, #061712 100%)',
      }}
      className="flex-1 flex flex-col min-h-0 text-zinc-100 relative overflow-hidden"
    >
      {/* Top Tabletop HUD */}
      <div className="px-3 py-2 border-b border-emerald-950/80 bg-zinc-950/75 backdrop-blur-sm flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-1.5 py-0.5 bg-[#D72600] text-white text-[10px] font-black italic rounded-[2px] shrink-0">
            UNO
          </span>
          <span className="text-[11px] text-zinc-200 truncate">{actionLog}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {players.length > 0 && (
            <span className="px-2 py-0.5 bg-zinc-900 border border-zinc-700 rounded-[2px] text-[10px] font-mono tabular-nums text-zinc-300">
              {players.length} Players
            </span>
          )}
          <div className="px-2 py-0.5 bg-zinc-900 border border-zinc-700 rounded-[2px] text-[10px] font-mono tabular-nums text-zinc-300 flex items-center gap-1">
            <Trophy size={11} className="text-amber-400" />
            <span>Wins: {unoWins}</span>
            <span className="text-zinc-600">·</span>
            <span>Best: {unoBest}</span>
          </div>
          {status === 'PLAYING' && (
            <button
              type="button"
              onClick={() => setStatus('PAUSED')}
              className="h-7 px-2.5 bg-zinc-800 hover:border-amber-500 border border-zinc-700 rounded-[2px] text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Pause size={11} />
              <span>Pause</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Baize Table */}
      <div className="flex-1 min-h-0 flex flex-col justify-between p-2 @sm:p-4 gap-2 overflow-y-auto overflow-x-hidden">
        {/* Opponent Table Seats Strip (supports unlimited players!) */}
        <div className="flex items-center gap-2 overflow-x-auto py-1 px-0.5 shrink-0">
          {otherSeats.map(({ player, idx }) => {
            const isTurn = status === 'PLAYING' && currentTurn === idx;
            const visibleBacks = Math.min(6, player.hand.length);
            return (
              <div
                key={player.id}
                className={`px-2.5 py-1.5 rounded-[4px] border bg-zinc-950/75 backdrop-blur-sm flex items-center gap-2.5 shrink-0 transition-colors ${
                  isTurn ? 'border-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.3)]' : 'border-emerald-900/70'
                }`}
              >
                <div className="flex -space-x-3 shrink-0">
                  {Array.from({ length: visibleBacks }).map((_, bIdx) => (
                    <div
                      key={bIdx}
                      style={{
                        transform: `rotate(${(bIdx - (visibleBacks - 1) / 2) * 5}deg)`,
                      }}
                      className="w-4 h-6 rounded-[2px] bg-zinc-900 border border-white/80 flex items-center justify-center shadow"
                    >
                      <div className="w-3 h-2 bg-[#D72600] rounded-full -rotate-12" />
                    </div>
                  ))}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold flex items-center gap-1 whitespace-nowrap">
                    <span>{player.name}</span>
                    {player.hand.length === 1 && player.calledUno && (
                      <span className="px-1 py-0.2 bg-[#D72600] text-white text-[9px] font-black italic rounded-[2px]">
                        UNO
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                    {player.hand.length} card{player.hand.length === 1 ? '' : 's'}
                    {isTurn ? ' · Playing' : ''}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Uncalled UNO Catch Banner */}
        {uncalledUnoTargets.length > 0 && status === 'PLAYING' && (
          <div className="flex items-center justify-center gap-2 shrink-0">
            {uncalledUnoTargets.map(({ p, idx }) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleCatchUno(idx)}
                className="h-7 px-3 bg-[#D72600] hover:bg-red-500 text-white border border-amber-300 text-[11px] font-extrabold rounded-[3px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <AlertTriangle size={12} />
                <span>Catch {p.name} (No UNO! +2)</span>
              </button>
            ))}
          </div>
        )}

        {/* Center Physical Draw Deck + Messy Discard Stack */}
        <div className="flex-1 flex flex-col items-center justify-center gap-2.5 min-h-[110px]">
          <div className="flex items-center gap-3 @sm:gap-8">
            {/* Realistic Physical Draw Stack */}
            <button
              type="button"
              disabled={!isViewingPlayersTurn || Boolean(drawnPlayableId)}
              onClick={() => handleAcceptDraw(viewingHumanIdx)}
              title={
                pendingDrawCount > 0
                  ? `Pick up +${pendingDrawCount} cards`
                  : 'Draw from deck (D)'
              }
              className={`relative w-[66px] h-[98px] @sm:w-[88px] @sm:h-[130px] rounded-[8px] p-[3px] bg-white shadow-[0_8px_0_#d4d4d8,0_14px_26px_rgba(0,0,0,0.6)] transition-transform ${
                isViewingPlayersTurn && !drawnPlayableId
                  ? 'cursor-pointer hover:-translate-y-1.5 ring-2 ring-amber-300'
                  : 'opacity-80 cursor-not-allowed'
              }`}
            >
              <div className="w-full h-full rounded-[5px] bg-zinc-950 flex flex-col items-center justify-center relative overflow-hidden border border-zinc-800">
                <div className="w-[82%] h-[58%] bg-[#D72600] rounded-full -rotate-[22deg] flex items-center justify-center border-2 border-amber-300/80 shadow-inner">
                  <span className="rotate-[22deg] text-base @sm:text-xl font-black italic text-[#ECD407] tracking-tight drop-shadow-[0_2px_0_#000]">
                    UNO
                  </span>
                </div>
                <span className="absolute bottom-1.5 text-[10px] font-mono tabular-nums text-zinc-300">
                  {pendingDrawCount > 0 ? `Take +${pendingDrawCount}` : `${drawPile.length} left`}
                </span>
              </div>
            </button>

            {/* Active Suit Color & Direction Indicator */}
            <div className="flex flex-col items-center gap-2">
              <div
                className={`px-3 py-1 rounded-[3px] border text-[11px] font-bold uppercase tracking-wider shadow ${CARD_THEME[activeColor].badge}`}
              >
                {CARD_THEME[activeColor].label}
              </div>
              <div className="px-2 py-0.5 rounded-[3px] bg-zinc-950/75 border border-emerald-800/80 flex items-center gap-1 text-[10px] font-mono text-zinc-200">
                <ArrowLeftRight size={11} className="text-amber-400" />
                <span>{direction === 1 ? 'Clockwise' : 'Counter-CW'}</span>
              </div>
              {pendingDrawCount > 0 && (
                <div className="px-2 py-0.5 rounded-[3px] bg-[#D72600] text-white text-[10px] font-black font-mono tabular-nums">
                  STACK +{pendingDrawCount}
                </div>
              )}
            </div>

            {/* Realistic Messy Discard Pile (last 5 cards angled on table) */}
            <div className="relative w-[66px] h-[98px] @sm:w-[88px] @sm:h-[130px] shrink-0">
              {visibleDiscardStack.map((entry, idx) => (
                <div
                  key={`${entry.card.id}-${idx}`}
                  style={{
                    transform: `translate3d(${entry.dx}px, ${entry.dy}px, 0) rotate(${entry.angle}deg)`,
                    zIndex: idx + 1,
                  }}
                  className="absolute inset-0 pointer-events-none"
                >
                  <RealUnoCardFace card={entry.card} size="lg" />
                </div>
              ))}
            </div>
          </div>

          {drawnPlayableId && viewingPlayer && (
            <div className="flex items-center gap-2 px-3 py-1.5 border border-amber-400 bg-zinc-950/90 rounded-[4px] shadow-lg">
              <span className="text-[11px] text-amber-300 font-semibold">
                Drawn card is playable:
              </span>
              <button
                type="button"
                onClick={() => {
                  const card = viewingPlayer.hand.find((c) => c.id === drawnPlayableId);
                  if (!card) return;
                  if (card.color === 'wild') setPendingWildCard(card);
                  else commitCardPlay(viewingHumanIdx, card);
                }}
                className="h-7 px-2.5 bg-amber-400 hover:bg-amber-300 text-zinc-950 text-[11px] font-bold rounded-[2px] cursor-pointer whitespace-nowrap"
              >
                Play Drawn
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawnPlayableId(null);
                  const nextIdx =
                    (((viewingHumanIdx + direction) % players.length) + players.length) %
                    players.length;
                  const activeHumans = players.filter((p) => p.isHuman).length;
                  advanceTurnWithGate(nextIdx, players, activeHumans);
                }}
                className="h-7 px-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap"
              >
                Keep &amp; Pass
              </button>
            </div>
          )}
        </div>

        {/* Fanned Physical Player Hand */}
        {viewingPlayer && (
          <div className="border-t border-emerald-900/70 bg-zinc-950/55 backdrop-blur-sm rounded-t-[6px] px-2.5 pt-2 pb-1.5 space-y-1.5 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`text-xs font-bold ${
                    isViewingPlayersTurn ? 'text-amber-400' : 'text-zinc-300'
                  }`}
                >
                  {isViewingPlayersTurn
                    ? `${viewingPlayer.name}'s Turn`
                    : `${activePlayer?.name ?? 'Opponent'}'s Turn`}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                  ({viewingPlayer.hand.length} cards)
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setPlayers((prev) =>
                      prev.map((p, idx) =>
                        idx === viewingHumanIdx
                          ? { ...p, hand: sortHandCards(p.hand) }
                          : p
                      )
                    )
                  }
                  className="h-7 px-2.5 bg-zinc-900 hover:border-amber-400 border border-zinc-700 text-zinc-200 text-[11px] font-semibold rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <ArrowUpDown size={11} />
                  <span>Sort Hand</span>
                </button>

                <button
                  type="button"
                  disabled={!canCallUno}
                  onClick={() => {
                    setPlayers((prev) =>
                      prev.map((p, idx) =>
                        idx === viewingHumanIdx ? { ...p, calledUno: true } : p
                      )
                    );
                    playCardSound('uno');
                    setActionLog(`${viewingPlayer.name} shouted UNO!`);
                  }}
                  className={`h-7 px-3 text-[11px] font-black italic tracking-wider rounded-[2px] border cursor-pointer whitespace-nowrap ${
                    viewingPlayer.calledUno
                      ? 'bg-emerald-500 text-zinc-950 border-emerald-300'
                      : canCallUno
                        ? 'bg-[#D72600] hover:bg-red-500 text-white border-amber-300'
                        : 'bg-zinc-900 text-zinc-500 border-zinc-800 opacity-50 cursor-not-allowed'
                  }`}
                >
                  {viewingPlayer.calledUno ? 'UNO!' : 'SHOUT UNO!'}
                </button>
              </div>
            </div>

            <div className="flex items-end justify-start @sm:justify-center overflow-x-auto pt-3 pb-1.5 px-2 @sm:px-3">
              {viewingPlayer.hand.map((card, idx) => {
                const mid = (viewingPlayer.hand.length - 1) / 2;
                const offset = idx - mid;
                const fanStep = viewingPlayer.hand.length > 10 ? 1.4 : 2.6;
                const angle = Math.max(-16, Math.min(16, offset * fanStep));
                const arcLift = Math.min(14, Math.abs(offset) * 1.4);

                const playable =
                  isViewingPlayersTurn &&
                  !pendingWildCard &&
                  Boolean(
                    topDiscard &&
                      canPlayCard(
                        card,
                        topDiscard,
                        activeColor,
                        pendingDrawCount,
                        stackDrawRule
                      )
                  ) &&
                  (!drawnPlayableId || card.id === drawnPlayableId);

                return (
                  <RealUnoCardFace
                    key={card.id}
                    card={card}
                    playable={playable}
                    dimmed={isViewingPlayersTurn && !playable}
                    disabled={!playable}
                    onClick={() => {
                      if (!playable) return;
                      if (card.color === 'wild') {
                        setPendingWildCard(card);
                      } else {
                        commitCardPlay(viewingHumanIdx, card);
                      }
                    }}
                    style={{
                      marginLeft: idx === 0 ? 0 : viewingPlayer.hand.length > 11 ? -22 : -14,
                      transform: `translateY(${playable ? arcLift - 6 : arcLift}px) rotate(${angle}deg)`,
                      zIndex: idx + 1,
                    }}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Pass-and-Play Privacy Curtain when >1 Human Seat */}
      {status === 'PLAYING' && privacyGateForTurn !== null && players[privacyGateForTurn] && (
        <div className="absolute inset-0 z-30 bg-zinc-950/95 backdrop-blur-sm flex flex-col items-center justify-center p-5 text-center space-y-4 overflow-y-auto">
          <div className="w-12 h-12 rounded-[4px] bg-[#D72600] text-white flex items-center justify-center shadow-lg shrink-0">
            <Eye size={24} />
          </div>
          <div>
            <div className="text-base font-bold">
              Pass Device to {players[privacyGateForTurn].name}
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Keep cards hidden until {players[privacyGateForTurn].name} is holding the screen.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPrivacyGateForTurn(null)}
            className="h-9 px-5 bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-bold rounded-[3px] flex items-center gap-2 cursor-pointer shrink-0"
          >
            <Check size={14} />
            <span>Reveal {players[privacyGateForTurn].name}&apos;s Cards</span>
          </button>
        </div>
      )}

      {/* Wild Color Chooser Overlay */}
      {pendingWildCard && (
        <div className="absolute inset-0 z-30 bg-black/70 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-xs p-4 bg-zinc-900 border border-zinc-700 rounded-[4px] space-y-3 text-center shadow-2xl my-auto">
            <div className="flex items-center justify-center gap-1.5 text-sm font-bold">
              <Sparkles size={15} className="text-amber-400" />
              <span>Choose Wild Color</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => commitCardPlay(viewingHumanIdx, pendingWildCard, col)}
                  style={{ backgroundColor: CARD_THEME[col].hex }}
                  className={`h-11 rounded-[4px] border-2 border-white/80 font-extrabold text-xs cursor-pointer shadow ${
                    col === 'yellow' ? 'text-zinc-950' : 'text-white'
                  }`}
                >
                  {CARD_THEME[col].label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Title & Unlimited Table Setup Screen */}
      {status === 'TITLE' && (
        <div className="absolute inset-0 z-30 bg-zinc-950/92 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center overflow-y-auto">
          <div className="w-full max-w-md space-y-4 my-auto">
            <div className="flex flex-col items-center gap-2">
              <div className="w-16 h-11 rounded-[6px] bg-[#D72600] border-2 border-white flex items-center justify-center -rotate-6 shadow-xl">
                <span className="text-lg font-black italic text-[#ECD407] tracking-tight">
                  UNO
                </span>
              </div>
              <div className="text-lg font-bold tracking-tight text-amber-400">
                Real-Life Table UNO
              </div>
              <p className="text-[11px] text-zinc-300 leading-relaxed max-w-sm">
                Authentic cards, messy discard stacks, fanned hands, draw stacking, and unlimited players with automatic multi-deck shuffling.
              </p>
            </div>

            <div className="p-3.5 border border-zinc-800 bg-zinc-900/90 rounded-[4px] space-y-3 text-left">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="flex items-center gap-1.5">
                    <Users size={13} className="text-amber-400" />
                    <span>Total Players (Unlimited)</span>
                  </span>
                  <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                    {Math.max(1, Math.ceil((parsedPlayerCount * 10) / 108))} deck
                    {parsedPlayerCount * 10 > 108 ? 's' : ''}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {PRESET_PLAYER_COUNTS.map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => {
                        setTotalPlayersInput(String(count));
                        if (humanPlayersCount > count) setHumanPlayersCount(count);
                      }}
                      className={`h-7 px-2.5 text-xs font-mono font-bold border rounded-[2px] cursor-pointer ${
                        parsedPlayerCount === count
                          ? 'bg-amber-500 text-zinc-950 border-amber-400'
                          : 'bg-zinc-950 text-zinc-300 border-zinc-700'
                      }`}
                    >
                      {count}P
                    </button>
                  ))}
                  <input
                    type="number"
                    min={2}
                    value={totalPlayersInput}
                    onChange={(e) => {
                      setTotalPlayersInput(e.target.value);
                      const val = Number.parseInt(e.target.value, 10);
                      if (Number.isFinite(val) && val >= 2 && humanPlayersCount > val) {
                        setHumanPlayersCount(val);
                      }
                    }}
                    aria-label="Custom number of players"
                    placeholder="Any #"
                    className="w-20 h-7 px-2 text-xs font-mono bg-zinc-950 border border-zinc-700 focus:border-amber-500 rounded-[2px] text-zinc-100 select-text"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800 text-xs">
                <div>
                  <div className="font-semibold">Human Players (Pass &amp; Play)</div>
                  <div className="text-[10px] text-zinc-400">
                    Remaining {Math.max(0, parsedPlayerCount - humanPlayersCount)} seats filled by AI bots
                  </div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={parsedPlayerCount}
                  value={humanPlayersCount}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    if (Number.isFinite(v)) {
                      setHumanPlayersCount(Math.max(1, Math.min(parsedPlayerCount, v)));
                    }
                  }}
                  aria-label="Human players count"
                  className="w-16 h-7 px-2 text-xs font-mono bg-zinc-950 border border-zinc-700 rounded-[2px] text-zinc-100 select-text"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-zinc-800 text-[11px]">
                <button
                  type="button"
                  onClick={() => setStackDrawRule((v) => !v)}
                  className={`h-8 px-2 border rounded-[2px] font-semibold cursor-pointer ${
                    stackDrawRule
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  Stack +2/+4: {stackDrawRule ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() => setDrawUntilPlayable((v) => !v)}
                  className={`h-8 px-2 border rounded-[2px] font-semibold cursor-pointer ${
                    drawUntilPlayable
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  Draw: {drawUntilPlayable ? 'Until Playable' : '1 Card'}
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => startNewGame(parsedPlayerCount, humanPlayersCount)}
              className="w-full h-10 px-6 bg-[#D72600] hover:bg-red-500 text-white text-xs font-extrabold rounded-[3px] flex items-center justify-center gap-2 cursor-pointer shadow-lg"
            >
              <Play size={14} fill="currentColor" />
              <span>Shuffle &amp; Deal ({parsedPlayerCount} Players)</span>
            </button>
          </div>
        </div>
      )}

      {/* Paused Overlay */}
      {status === 'PAUSED' && (
        <div className="absolute inset-0 z-30 bg-zinc-950/88 backdrop-blur-[1px] flex flex-col items-center justify-center p-5 text-center space-y-3 overflow-y-auto">
          <Layers size={24} className="text-amber-400 shrink-0" />
          <div className="text-base font-bold text-amber-400">Table Paused</div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setStatus('PLAYING')}
              className="h-8 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold rounded-[2px] flex items-center gap-1.5 cursor-pointer"
            >
              <Play size={12} fill="currentColor" />
              <span>Resume</span>
            </button>
            <button
              type="button"
              onClick={() => startNewGame()}
              className="h-8 px-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={12} />
              <span>Redeal</span>
            </button>
            <button
              type="button"
              onClick={() => setStatus('TITLE')}
              className="h-8 px-4 bg-zinc-900 border border-zinc-700 text-zinc-300 text-xs font-semibold rounded-[2px] cursor-pointer"
            >
              Setup
            </button>
          </div>
        </div>
      )}

      {/* Game Over Overlay */}
      {status === 'GAME_OVER' && (
        <div className="absolute inset-0 z-30 bg-zinc-950/90 backdrop-blur-[1px] flex flex-col items-center justify-center p-5 text-center space-y-3 overflow-y-auto">
          <div className="w-11 h-11 rounded-[4px] bg-amber-500/20 border border-amber-500/50 text-amber-400 flex items-center justify-center shrink-0">
            <Trophy size={22} />
          </div>
          <div className="text-base font-bold">
            {winnerName === 'You' ? 'You Won the Table!' : `${winnerName} Wins!`}
          </div>
          <div className="text-xs font-mono tabular-nums text-zinc-300">
            Table Bonus: +{roundPoints} pts · Total Wins: {unoWins}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => startNewGame()}
              className="h-9 px-5 bg-[#D72600] hover:bg-red-500 text-white text-xs font-bold rounded-[3px] flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw size={13} />
              <span>Deal Again</span>
            </button>
            <button
              type="button"
              onClick={() => setStatus('TITLE')}
              className="h-9 px-4 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold rounded-[3px] cursor-pointer"
            >
              Change Players
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
