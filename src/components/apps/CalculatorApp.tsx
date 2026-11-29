import { useCallback, useEffect, useState } from 'react';
import { Copy, Check, Delete, History, Trash2 } from 'lucide-react';

interface HistoryEntry {
  id: string;
  expression: string;
  result: string;
}

interface CalculatorAppProps {
  isFocused: boolean;
}

// Safe recursive-descent math evaluator
function evaluateMathExpression(rawExpr: string): string {
  const sanitized = rawExpr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, `(${Math.PI})`)
    .replace(/\be\b/g, `(${Math.E})`)
    .trim();

  if (!sanitized) return '0';

  type Token =
    | { type: 'num'; val: number }
    | { type: 'op'; val: string }
    | { type: 'fn'; val: string }
    | { type: 'paren'; val: '(' | ')' };

  const tokens: Token[] = [];
  let i = 0;

  while (i < sanitized.length) {
    const ch = sanitized[i];
    if (ch === ' ') {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      while (i < sanitized.length && ((sanitized[i] >= '0' && sanitized[i] <= '9') || sanitized[i] === '.')) {
        numStr += sanitized[i++];
      }
      const val = Number(numStr);
      if (Number.isNaN(val)) throw new Error('Invalid number');
      tokens.push({ type: 'num', val });
      continue;
    }
    if (ch >= 'a' && ch <= 'z') {
      let fn = '';
      while (i < sanitized.length && sanitized[i] >= 'a' && sanitized[i] <= 'z') {
        fn += sanitized[i++];
      }
      tokens.push({ type: 'fn', val: fn });
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', val: ch });
      i++;
      continue;
    }
    if ('+-*/^%'.includes(ch)) {
      tokens.push({ type: 'op', val: ch });
      i++;
      continue;
    }
    throw new Error('Invalid token');
  }

  // Insert implicit multiplication tokens (e.g. 2(3), (2)(3), 3sin(30), 2π)
  const expanded: Token[] = [];
  for (let idx = 0; idx < tokens.length; idx++) {
    const curr = tokens[idx];
    const prev = expanded[expanded.length - 1];
    if (prev) {
      const prevEndsValue =
        prev.type === 'num' ||
        (prev.type === 'paren' && prev.val === ')') ||
        (prev.type === 'op' && prev.val === '%');
      const currStartsValue =
        curr.type === 'num' ||
        curr.type === 'fn' ||
        (curr.type === 'paren' && curr.val === '(');
      if (prevEndsValue && currStartsValue) {
        expanded.push({ type: 'op', val: '*' });
      }
    }
    expanded.push(curr);
  }
  tokens.length = 0;
  tokens.push(...expanded);

  let pos = 0;

  const parseExpr = (): number => {
    let left = parseTerm();
    while (pos < tokens.length) {
      const t = tokens[pos];
      if (t.type === 'op' && (t.val === '+' || t.val === '-')) {
        pos++;
        const right = parseTerm();
        left = t.val === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (pos < tokens.length) {
      const t = tokens[pos];
      if (t.type === 'op' && (t.val === '*' || t.val === '/' || t.val === '%')) {
        if (t.val === '%') {
          const next = tokens[pos + 1];
          const nextStartsValue =
            next &&
            (next.type === 'num' ||
              next.type === 'fn' ||
              (next.type === 'paren' && next.val === '(') ||
              (next.type === 'op' && (next.val === '-' || next.val === '+')));
          if (!nextStartsValue) {
            pos++;
            left /= 100;
            continue;
          }
        }
        pos++;
        const right = parsePower();
        if (t.val === '*') left *= right;
        else if (t.val === '/') {
          if (right === 0) throw new Error('Division by zero');
          left /= right;
        } else {
          if (right === 0) throw new Error('Division by zero');
          left %= right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (pos < tokens.length && tokens[pos].type === 'op' && tokens[pos].val === '^') {
      pos++;
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (pos < tokens.length && tokens[pos].type === 'op' && (tokens[pos].val === '-' || tokens[pos].val === '+')) {
      const op = tokens[pos].val;
      pos++;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const t = tokens[pos];
    if (!t) throw new Error('Unexpected end');
    if (t.type === 'num') {
      pos++;
      return t.val;
    }
    if (t.type === 'fn') {
      pos++;
      const arg = parsePrimary();
      switch (t.val) {
        case 'sin':
          return Math.sin((arg * Math.PI) / 180);
        case 'cos':
          return Math.cos((arg * Math.PI) / 180);
        case 'tan':
          return Math.tan((arg * Math.PI) / 180);
        case 'sqrt':
          if (arg < 0) throw new Error('Negative sqrt');
          return Math.sqrt(arg);
        case 'ln':
          if (arg <= 0) throw new Error('Domain error');
          return Math.log(arg);
        case 'log':
          if (arg <= 0) throw new Error('Domain error');
          return Math.log10(arg);
        default:
          throw new Error(`Unknown fn ${t.val}`);
      }
    }
    if (t.type === 'paren' && t.val === '(') {
      pos++;
      const val = parseExpr();
      if (tokens[pos]?.type === 'paren' && tokens[pos].val === ')') {
        pos++;
      }
      return val;
    }
    throw new Error('Syntax error');
  };

  const result = parseExpr();
  if (!Number.isFinite(result)) throw new Error('Math error');
  return Number(result.toPrecision(12)).toString();
}

export function CalculatorApp({ isFocused }: CalculatorAppProps) {
  const [expression, setExpression] = useState('0');
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [errorState, setErrorState] = useState(false);
  const [scientific, setScientific] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const appendToken = useCallback(
    (token: string) => {
      setErrorState(false);
      const startsNewValue = /^(?:[0-9(πe]|sin\(|cos\(|tan\(|sqrt\(|ln\(|log\()$/.test(token);
      setExpression((prev) => {
        if (lastResult !== null && (startsNewValue || token === '.')) {
          setLastResult(null);
          return token === '.' ? '0.' : token;
        }
        if (lastResult !== null) {
          setLastResult(null);
        }
        if (prev === '0' && startsNewValue) {
          return token;
        }
        return prev + token;
      });
    },
    [lastResult]
  );

  const handleClear = useCallback(() => {
    setExpression('0');
    setLastResult(null);
    setErrorState(false);
  }, []);

  const handleBackspace = useCallback(() => {
    setErrorState(false);
    setExpression((prev) => {
      if (prev.length <= 1) return '0';
      return prev.slice(0, -1);
    });
  }, []);

  const handleToggleSign = useCallback(() => {
    setErrorState(false);
    setLastResult(null);
    setExpression((prev) => {
      if (prev === '0') return '0';
      return prev.startsWith('-') ? prev.slice(1) : `-${prev}`;
    });
  }, []);

  const handleEvaluate = useCallback(() => {
    try {
      const res = evaluateMathExpression(expression);
      setHistory((prev) => [
        { id: `calc-${Date.now()}`, expression, result: res },
        ...prev.slice(0, 29),
      ]);
      setExpression(res);
      setLastResult(res);
      setErrorState(false);
    } catch {
      setErrorState(true);
    }
  }, [expression]);

  useEffect(() => {
    if (!isFocused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

      if (/^[0-9.()]$/.test(e.key)) {
        e.preventDefault();
        appendToken(e.key);
      } else if (e.key === '+') {
        e.preventDefault();
        appendToken('+');
      } else if (e.key === '-') {
        e.preventDefault();
        appendToken('−');
      } else if (e.key === '*') {
        e.preventDefault();
        appendToken('×');
      } else if (e.key === '/') {
        e.preventDefault();
        appendToken('÷');
      } else if (e.key === '%') {
        e.preventDefault();
        appendToken('%');
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        handleEvaluate();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleClear();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFocused, appendToken, handleEvaluate, handleBackspace, handleClear]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(expression);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const standardButtons: Array<{ label: string; kind: 'fn' | 'op' | 'num' | 'eq'; action: () => void; span?: number }> = [
    { label: 'AC', kind: 'fn', action: handleClear },
    { label: '±', kind: 'fn', action: handleToggleSign },
    { label: '%', kind: 'fn', action: () => appendToken('%') },
    { label: '÷', kind: 'op', action: () => appendToken('÷') },
    { label: '7', kind: 'num', action: () => appendToken('7') },
    { label: '8', kind: 'num', action: () => appendToken('8') },
    { label: '9', kind: 'num', action: () => appendToken('9') },
    { label: '×', kind: 'op', action: () => appendToken('×') },
    { label: '4', kind: 'num', action: () => appendToken('4') },
    { label: '5', kind: 'num', action: () => appendToken('5') },
    { label: '6', kind: 'num', action: () => appendToken('6') },
    { label: '−', kind: 'op', action: () => appendToken('−') },
    { label: '1', kind: 'num', action: () => appendToken('1') },
    { label: '2', kind: 'num', action: () => appendToken('2') },
    { label: '3', kind: 'num', action: () => appendToken('3') },
    { label: '+', kind: 'op', action: () => appendToken('+') },
    { label: '0', kind: 'num', action: () => appendToken('0'), span: 2 },
    { label: '.', kind: 'num', action: () => appendToken('.') },
    { label: '=', kind: 'eq', action: handleEvaluate },
  ];

  const scientificButtons: Array<{ label: string; action: () => void }> = [
    { label: 'sin', action: () => appendToken('sin(') },
    { label: 'cos', action: () => appendToken('cos(') },
    { label: 'tan', action: () => appendToken('tan(') },
    { label: '√', action: () => appendToken('sqrt(') },
    { label: 'x²', action: () => appendToken('^2') },
    { label: 'xʸ', action: () => appendToken('^') },
    { label: 'ln', action: () => appendToken('ln(') },
    { label: 'log', action: () => appendToken('log(') },
    { label: '(', action: () => appendToken('(') },
    { label: ')', action: () => appendToken(')') },
    { label: 'π', action: () => appendToken('π') },
    { label: 'e', action: () => appendToken('e') },
  ];

  return (
    <div className="h-full flex flex-col @md:flex-row bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 select-none overflow-y-auto overflow-x-hidden">
      {/* Main Keypad Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 p-2.5 @sm:p-4 gap-2 @sm:gap-3">
        {/* Top Mode Bar */}
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center border border-zinc-300 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 p-0.5 rounded-[2px]">
            <button
              type="button"
              onClick={() => setScientific(false)}
              className={`h-7 px-2.5 @sm:px-3 text-xs font-medium rounded-[1px] transition-colors duration-100 cursor-pointer whitespace-nowrap ${
                !scientific
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              Standard
            </button>
            <button
              type="button"
              onClick={() => setScientific(true)}
              className={`h-7 px-2.5 @sm:px-3 text-xs font-medium rounded-[1px] transition-colors duration-100 cursor-pointer whitespace-nowrap ${
                scientific
                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              Scientific
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              title="Copy display value"
              aria-label="Copy display value"
              className="w-8 h-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] text-zinc-600 dark:text-zinc-300 transition-colors duration-100 cursor-pointer"
            >
              {copied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
            </button>
            <button
              type="button"
              onClick={() => setShowHistory((prev) => !prev)}
              title="Toggle Tape History"
              aria-label="Toggle Tape History"
              className={`w-8 h-8 flex items-center justify-center border rounded-[2px] transition-colors duration-100 cursor-pointer ${
                showHistory
                  ? 'bg-amber-500 text-zinc-950 border-amber-500'
                  : 'border-zinc-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 text-zinc-600 dark:text-zinc-300'
              }`}
            >
              <History size={14} />
            </button>
          </div>
        </div>

        {/* Display Panel */}
        <div className="p-2 @sm:p-3.5 border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] flex flex-col items-end justify-between min-h-[58px] @sm:min-h-[82px] shrink-0">
          <div className="w-full flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
            <span className="font-semibold tracking-tight">{scientific ? 'DEG' : 'STD'}</span>
            <div className="flex items-center gap-2 min-w-0">
              {lastResult !== null && history[0] && (
                <span className="truncate text-zinc-400 dark:text-zinc-500">
                  {history[0].expression} =
                </span>
              )}
              <button
                type="button"
                onClick={handleBackspace}
                aria-label="Backspace"
                title="Backspace"
                className="w-7 h-7 flex items-center justify-center rounded-[2px] hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-amber-500 transition-colors duration-100 cursor-pointer shrink-0"
              >
                <Delete size={14} />
              </button>
            </div>
          </div>
          <div
            className={`w-full text-right font-mono tabular-nums text-xl @sm:text-3xl font-semibold tracking-tight truncate pt-0.5 ${
              errorState ? 'text-red-500' : 'text-zinc-900 dark:text-zinc-50'
            }`}
          >
            {errorState ? 'Error' : expression}
          </div>
        </div>

        {/* Scientific Row */}
        {scientific && (
          <div className="grid grid-cols-4 gap-1 shrink-0">
            {scientificButtons.map((btn) => (
              <button
                key={btn.label}
                type="button"
                onClick={btn.action}
                className="h-7 @sm:h-8 text-[11px] @sm:text-xs font-mono font-medium border border-zinc-300 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 hover:border-amber-500 active:scale-[0.97] rounded-[2px] gpu-120 transition-transform duration-100 cursor-pointer"
              >
                {btn.label}
              </button>
            ))}
          </div>
        )}

        {/* Standard Grid */}
        <div className="flex-1 grid grid-cols-4 gap-1 @sm:gap-1.5 min-h-0">
          {standardButtons.map((btn) => {
            const style =
              btn.kind === 'eq'
                ? 'bg-amber-500 text-zinc-950 border-amber-500 hover:bg-amber-400 font-bold'
                : btn.kind === 'op'
                  ? 'bg-zinc-200 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-amber-600 dark:text-amber-400 hover:border-amber-500 font-semibold'
                  : btn.kind === 'fn'
                    ? 'bg-zinc-100 dark:bg-zinc-900 border-zinc-300 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-400 font-medium'
                    : 'bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-600 font-medium';

            return (
              <button
                key={btn.label}
                type="button"
                onClick={btn.action}
                className={`${btn.span === 2 ? 'col-span-2' : ''} min-h-[28px] @sm:min-h-[38px] border rounded-[2px] text-sm @sm:text-base font-mono tabular-nums flex items-center justify-center active:scale-[0.97] gpu-120 transition-transform duration-100 cursor-pointer ${style}`}
              >
                {btn.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Collapsible History Tape */}
      {showHistory && (
        <aside className="w-full @md:w-56 h-36 @md:h-auto border-t @md:border-t-0 @md:border-l border-zinc-300 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900/80 flex flex-col shrink-0 min-h-0">
          <div className="h-11 px-3 flex items-center justify-between border-b border-zinc-300 dark:border-zinc-800 shrink-0">
            <span className="text-xs font-semibold">Tape</span>
            <button
              type="button"
              onClick={() => setHistory([])}
              title="Clear history"
              aria-label="Clear history"
              className="w-7 h-7 flex items-center justify-center rounded-[2px] text-zinc-500 hover:text-red-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <Trash2 size={13} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5 min-h-0">
            {history.length === 0 ? (
              <div className="text-xs text-zinc-500 p-4 text-center">No calculations yet</div>
            ) : (
              history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setExpression(item.result);
                    setErrorState(false);
                  }}
                  className="w-full text-right p-2.5 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:border-amber-500 rounded-[2px] transition-colors duration-100 cursor-pointer"
                >
                  <div className="text-[11px] font-mono text-zinc-500 truncate">{item.expression}</div>
                  <div className="text-sm font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 truncate">
                    = {item.result}
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
