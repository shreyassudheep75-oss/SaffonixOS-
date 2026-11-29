import React, { useEffect, useRef, useState } from 'react';
import { Code2, Copy, Check, Play, Terminal, Trash2 } from 'lucide-react';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';

const PYTHON_CODE_STORAGE_KEY = 'saffonixos_python_scratch_v1';

type PyVal = string | number | boolean | null | PyVal[];

interface Env {
  [name: string]: PyVal;
}

function formatPyVal(val: PyVal): string {
  if (val === null) return 'None';
  if (typeof val === 'boolean') return val ? 'True' : 'False';
  if (Array.isArray(val)) {
    return `[${val.map((item) => (typeof item === 'string' ? `'${item}'` : formatPyVal(item))).join(', ')}]`;
  }
  return String(val);
}

function isTruthy(val: PyVal): boolean {
  if (val === null || val === false || val === 0 || val === '') return false;
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

function splitTopLevel(input: string, separator = ','): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);

    if (ch === separator && parenDepth === 0 && bracketDepth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0 || parts.length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

function stripInlineComment(line: string): string {
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote) {
      if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') return line.slice(0, i);
  }
  return line;
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'punc'; value: string };

function tokenizeExpr(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      let val = '';
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < src.length) {
          const next = src[i + 1];
          val += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          i += 2;
        } else {
          val += src[i];
          i += 1;
        }
      }
      if (i >= src.length) throw new Error('Unterminated string literal');
      i += 1;
      tokens.push({ type: 'str', value: val });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let numStr = '';
      while (i < src.length && /[0-9.]/.test(src[i])) {
        numStr += src[i];
        i += 1;
      }
      const n = Number(numStr);
      if (Number.isNaN(n)) throw new Error(`Invalid number: ${numStr}`);
      tokens.push({ type: 'num', value: n });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let id = '';
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i])) {
        id += src[i];
        i += 1;
      }
      if (id === 'and' || id === 'or' || id === 'not' || id === 'in') {
        tokens.push({ type: 'op', value: id });
      } else {
        tokens.push({ type: 'id', value: id });
      }
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['**', '//', '==', '!=', '<=', '>='].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-*/%<>'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if ('()[],'.includes(ch)) {
      tokens.push({ type: 'punc', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  return tokens;
}

function evalPythonExpr(exprSrc: string, env: Env): PyVal {
  const tokens = tokenizeExpr(exprSrc);
  let idx = 0;
  const peek = () => tokens[idx];
  const consume = () => tokens[idx++];

  const parseOr = (): PyVal => {
    let left = parseAnd();
    while (peek()?.type === 'op' && peek()?.value === 'or') {
      consume();
      const right = parseAnd();
      left = isTruthy(left) ? left : right;
    }
    return left;
  };

  const parseAnd = (): PyVal => {
    let left = parseNot();
    while (peek()?.type === 'op' && peek()?.value === 'and') {
      consume();
      const right = parseNot();
      left = isTruthy(left) ? right : left;
    }
    return left;
  };

  const parseNot = (): PyVal => {
    if (peek()?.type === 'op' && peek()?.value === 'not') {
      consume();
      return !isTruthy(parseNot());
    }
    return parseCompare();
  };

  const parseCompare = (): PyVal => {
    let left = parseAddSub();
    while (
      peek()?.type === 'op' &&
      ['==', '!=', '<', '<=', '>', '>=', 'in'].includes(String(peek()?.value))
    ) {
      const op = String(consume().value);
      const right = parseAddSub();
      if (op === '==') left = left === right;
      else if (op === '!=') left = left !== right;
      else if (op === '<') left = (left as number) < (right as number);
      else if (op === '<=') left = (left as number) <= (right as number);
      else if (op === '>') left = (left as number) > (right as number);
      else if (op === '>=') left = (left as number) >= (right as number);
      else if (op === 'in') {
        if (typeof right === 'string') left = right.includes(String(left));
        else if (Array.isArray(right)) left = right.includes(left);
        else throw new Error('Right operand of "in" must be a list or string');
      }
    }
    return left;
  };

  const parseAddSub = (): PyVal => {
    let left = parseMulDiv();
    while (peek()?.type === 'op' && (peek()?.value === '+' || peek()?.value === '-')) {
      const op = String(consume().value);
      const right = parseMulDiv();
      if (op === '+') {
        if (typeof left === 'string' || typeof right === 'string') {
          left = formatPyVal(left) + formatPyVal(right);
        } else if (Array.isArray(left) && Array.isArray(right)) {
          left = [...left, ...right];
        } else {
          left = Number(left) + Number(right);
        }
      } else {
        left = Number(left) - Number(right);
      }
    }
    return left;
  };

  const parseMulDiv = (): PyVal => {
    let left = parsePower();
    while (
      peek()?.type === 'op' &&
      ['*', '/', '//', '%'].includes(String(peek()?.value))
    ) {
      const op = String(consume().value);
      const right = parsePower();
      if (op === '*') {
        if (typeof left === 'string' && typeof right === 'number') {
          left = left.repeat(Math.max(0, Math.floor(right)));
        } else {
          left = Number(left) * Number(right);
        }
      } else if (op === '/') {
        if (Number(right) === 0) throw new Error('ZeroDivisionError: division by zero');
        left = Number(left) / Number(right);
      } else if (op === '//') {
        if (Number(right) === 0) throw new Error('ZeroDivisionError: integer division by zero');
        left = Math.floor(Number(left) / Number(right));
      } else {
        if (Number(right) === 0) throw new Error('ZeroDivisionError: integer modulo by zero');
        left = Number(left) % Number(right);
      }
    }
    return left;
  };

  const parsePower = (): PyVal => {
    const base = parseUnary();
    if (peek()?.type === 'op' && peek()?.value === '**') {
      consume();
      const exp = parsePower();
      return Math.pow(Number(base), Number(exp));
    }
    return base;
  };

  const parseUnary = (): PyVal => {
    if (peek()?.type === 'op' && peek()?.value === '-') {
      consume();
      return -Number(parseUnary());
    }
    if (peek()?.type === 'op' && peek()?.value === '+') {
      consume();
      return +Number(parseUnary());
    }
    return parsePrimary();
  };

  const callBuiltin = (fnName: string, args: PyVal[]): PyVal => {
    switch (fnName) {
      case 'len': {
        const target = args[0];
        if (typeof target === 'string' || Array.isArray(target)) return target.length;
        throw new Error('object has no len()');
      }
      case 'int':
        return Math.trunc(Number(args[0] ?? 0));
      case 'float':
        return Number(args[0] ?? 0);
      case 'str':
        return args[0] === undefined ? '' : formatPyVal(args[0]);
      case 'bool':
        return args[0] === undefined ? false : isTruthy(args[0]);
      case 'abs':
        return Math.abs(Number(args[0] ?? 0));
      case 'round': {
        const val = Number(args[0] ?? 0);
        const digits = Number(args[1] ?? 0);
        const factor = Math.pow(10, digits);
        return Math.round(val * factor) / factor;
      }
      case 'min': {
        const flat = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
        return Math.min(...flat.map(Number));
      }
      case 'max': {
        const flat = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
        return Math.max(...flat.map(Number));
      }
      case 'sum': {
        const list = Array.isArray(args[0]) ? args[0] : args;
        return list.reduce<number>((acc, item) => acc + Number(item), 0);
      }
      case 'range': {
        let start = 0;
        let stop = 0;
        let step = 1;
        if (args.length === 1) stop = Number(args[0]);
        else if (args.length >= 2) {
          start = Number(args[0]);
          stop = Number(args[1]);
          if (args.length >= 3) step = Number(args[2]);
        }
        if (step === 0) throw new Error('range() arg 3 must not be zero');
        const out: number[] = [];
        for (
          let n = start;
          step > 0 ? n < stop : n > stop;
          n += step
        ) {
          out.push(n);
          if (out.length > 5000) throw new Error('range() exceeded 5000 element limit');
        }
        return out;
      }
      default:
        throw new Error(`NameError: name '${fnName}' is not defined`);
    }
  };

  const parsePrimary = (): PyVal => {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression');

    if (t.type === 'num') {
      consume();
      return t.value;
    }
    if (t.type === 'str') {
      consume();
      return t.value;
    }
    if (t.type === 'punc' && t.value === '(') {
      consume();
      const val = parseOr();
      const close = consume();
      if (!close || close.value !== ')') throw new Error('Expected closing ")"');
      return val;
    }
    if (t.type === 'punc' && t.value === '[') {
      consume();
      const items: PyVal[] = [];
      while (peek() && !(peek()?.type === 'punc' && peek()?.value === ']')) {
        items.push(parseOr());
        if (peek()?.type === 'punc' && peek()?.value === ',') consume();
        else break;
      }
      const close = consume();
      if (!close || close.value !== ']') throw new Error('Expected closing "]"');
      return items;
    }
    if (t.type === 'id') {
      consume();
      if (t.value === 'True') return true;
      if (t.value === 'False') return false;
      if (t.value === 'None') return null;

      let current: PyVal;
      if (peek()?.type === 'punc' && peek()?.value === '(') {
        consume();
        const args: PyVal[] = [];
        while (peek() && !(peek()?.type === 'punc' && peek()?.value === ')')) {
          args.push(parseOr());
          if (peek()?.type === 'punc' && peek()?.value === ',') consume();
          else break;
        }
        const close = consume();
        if (!close || close.value !== ')') throw new Error('Expected closing ")"');
        current = callBuiltin(t.value, args);
      } else {
        if (!(t.value in env)) {
          throw new Error(`NameError: name '${t.value}' is not defined`);
        }
        current = env[t.value];
      }

      while (peek()?.type === 'punc' && peek()?.value === '[') {
        consume();
        const indexVal = Number(parseOr());
        const close = consume();
        if (!close || close.value !== ']') throw new Error('Expected closing "]"');
        if (Array.isArray(current) || typeof current === 'string') {
          const norm = indexVal < 0 ? current.length + indexVal : indexVal;
          if (norm < 0 || norm >= current.length) throw new Error('IndexError: index out of range');
          current = current[norm];
        } else {
          throw new Error('TypeError: object is not subscriptable');
        }
      }
      return current;
    }

    throw new Error(`SyntaxError near "${t.value}"`);
  };

  const value = parseOr();
  if (idx < tokens.length) {
    throw new Error(`SyntaxError near "${tokens[idx].value}"`);
  }
  return value;
}

function executePythonScript(source: string): string {
  const rawLines = source.split('\n');
  const parsedLines = rawLines
    .map((line, index) => {
      const cleaned = stripInlineComment(line);
      const trimmed = cleaned.trim();
      const indent = cleaned.length - cleaned.trimStart().length;
      return { lineNo: index + 1, indent, trimmed };
    })
    .filter((entry) => entry.trimmed.length > 0);

  const env: Env = {};
  const outputs: string[] = [];
  let steps = 0;
  const MAX_STEPS = 8000;

  const tick = (lineNo: number) => {
    steps += 1;
    if (steps > MAX_STEPS) {
      throw new Error(`Execution limit exceeded at line ${lineNo}`);
    }
  };

  const runBlock = (startIdx: number, minIndent: number): number => {
    let i = startIdx;
    while (i < parsedLines.length) {
      const current = parsedLines[i];
      if (current.indent < minIndent) break;
      tick(current.lineNo);

      const stmt = current.trimmed;

      if (stmt.startsWith('print(') && stmt.endsWith(')')) {
        const inner = stmt.slice(6, -1).trim();
        if (!inner) {
          outputs.push('');
        } else {
          const args = splitTopLevel(inner, ',');
          const rendered = args.map((arg) => formatPyVal(evalPythonExpr(arg, env)));
          outputs.push(rendered.join(' '));
        }
        i += 1;
        continue;
      }

      const ifMatch = stmt.match(/^if\s+(.+):$/);
      if (ifMatch) {
        let taken = isTruthy(evalPythonExpr(ifMatch[1], env));
        let j = i + 1;
        const bodyIndent =
          j < parsedLines.length && parsedLines[j].indent > current.indent
            ? parsedLines[j].indent
            : current.indent + 1;

        if (taken && j < parsedLines.length && parsedLines[j].indent >= bodyIndent) {
          j = runBlock(j, bodyIndent);
        } else {
          while (j < parsedLines.length && parsedLines[j].indent > current.indent) {
            j += 1;
          }
        }

        while (j < parsedLines.length && parsedLines[j].indent === current.indent) {
          const branchStmt = parsedLines[j].trimmed;
          const elifMatch = branchStmt.match(/^elif\s+(.+):$/);
          const isElse = branchStmt === 'else:';
          if (!elifMatch && !isElse) break;

          const branchStart = j + 1;
          const branchIndent =
            branchStart < parsedLines.length && parsedLines[branchStart].indent > current.indent
              ? parsedLines[branchStart].indent
              : current.indent + 1;

          let shouldRun = false;
          if (!taken) {
            shouldRun = elifMatch ? isTruthy(evalPythonExpr(elifMatch[1], env)) : true;
            if (shouldRun) taken = true;
          }

          if (
            shouldRun &&
            branchStart < parsedLines.length &&
            parsedLines[branchStart].indent >= branchIndent
          ) {
            j = runBlock(branchStart, branchIndent);
          } else {
            j = branchStart;
            while (j < parsedLines.length && parsedLines[j].indent > current.indent) {
              j += 1;
            }
          }
        }
        i = j;
        continue;
      }

      const forMatch = stmt.match(/^for\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+in\s+(.+):$/);
      if (forMatch) {
        const varName = forMatch[1];
        const iterable = evalPythonExpr(forMatch[2], env);
        const items: PyVal[] = Array.isArray(iterable)
          ? iterable
          : typeof iterable === 'string'
            ? iterable.split('')
            : (() => {
                throw new Error(`TypeError at line ${current.lineNo}: object is not iterable`);
              })();

        const bodyStart = i + 1;
        let bodyEnd = bodyStart;
        const bodyIndent =
          bodyStart < parsedLines.length && parsedLines[bodyStart].indent > current.indent
            ? parsedLines[bodyStart].indent
            : current.indent + 1;
        while (bodyEnd < parsedLines.length && parsedLines[bodyEnd].indent > current.indent) {
          bodyEnd += 1;
        }
        for (const item of items) {
          tick(current.lineNo);
          env[varName] = item;
          if (bodyStart < bodyEnd) {
            runBlock(bodyStart, bodyIndent);
          }
        }
        i = bodyEnd;
        continue;
      }

      const whileMatch = stmt.match(/^while\s+(.+):$/);
      if (whileMatch) {
        const condExpr = whileMatch[1];
        const bodyStart = i + 1;
        let bodyEnd = bodyStart;
        const bodyIndent =
          bodyStart < parsedLines.length && parsedLines[bodyStart].indent > current.indent
            ? parsedLines[bodyStart].indent
            : current.indent + 1;
        while (bodyEnd < parsedLines.length && parsedLines[bodyEnd].indent > current.indent) {
          bodyEnd += 1;
        }
        while (isTruthy(evalPythonExpr(condExpr, env))) {
          tick(current.lineNo);
          if (bodyStart < bodyEnd) {
            runBlock(bodyStart, bodyIndent);
          }
        }
        i = bodyEnd;
        continue;
      }

      const augMatch = stmt.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*(\+=|-=|\*=|\/=)\s*(.+)$/);
      if (augMatch) {
        const [, varName, op, rhs] = augMatch;
        if (!(varName in env)) {
          throw new Error(`NameError at line ${current.lineNo}: '${varName}' is not defined`);
        }
        const rightVal = evalPythonExpr(rhs, env);
        const leftVal = env[varName];
        if (op === '+=') {
          env[varName] =
            typeof leftVal === 'string' || typeof rightVal === 'string'
              ? formatPyVal(leftVal) + formatPyVal(rightVal)
              : Number(leftVal) + Number(rightVal);
        } else if (op === '-=') {
          env[varName] = Number(leftVal) - Number(rightVal);
        } else if (op === '*=') {
          env[varName] = Number(leftVal) * Number(rightVal);
        } else {
          if (Number(rightVal) === 0) throw new Error('ZeroDivisionError: division by zero');
          env[varName] = Number(leftVal) / Number(rightVal);
        }
        i += 1;
        continue;
      }

      const assignMatch = stmt.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/);
      if (assignMatch) {
        const [, varName, rhs] = assignMatch;
        env[varName] = evalPythonExpr(rhs, env);
        i += 1;
        continue;
      }

      // Expression statement (e.g., list.append)
      const appendMatch = stmt.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.append\((.+)\)$/);
      if (appendMatch) {
        const target = env[appendMatch[1]];
        if (!Array.isArray(target)) {
          throw new Error(`AttributeError at line ${current.lineNo}: '${appendMatch[1]}' is not a list`);
        }
        target.push(evalPythonExpr(appendMatch[2], env));
        i += 1;
        continue;
      }

      evalPythonExpr(stmt, env);
      i += 1;
    }
    return i;
  };

  runBlock(0, 0);
  return outputs.length > 0
    ? outputs.join('\n')
    : 'Program finished with exit code 0 (no stdout output).';
}

export function PythonApp() {
  const initialLocalRef = useRef<boolean>(
    safeLocalStorageGet<string>(PYTHON_CODE_STORAGE_KEY) !== null
  );
  const hydratedRef = useRef<boolean>(false);
  const [code, setCode] = useState<string>(() => {
    const saved = safeLocalStorageGet<string>(PYTHON_CODE_STORAGE_KEY);
    return typeof saved === 'string' ? saved : '';
  });
  const [output, setOutput] = useState<string>('');
  const [hasError, setHasError] = useState(false);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readCustomizationIDB<string>(PYTHON_CODE_STORAGE_KEY).then((stored) => {
      if (cancelled) return;
      hydratedRef.current = true;
      if (typeof stored === 'string' && !initialLocalRef.current) {
        setCode(stored);
        safeLocalStorageSet(PYTHON_CODE_STORAGE_KEY, stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(PYTHON_CODE_STORAGE_KEY, code);
    void writeCustomizationIDB(PYTHON_CODE_STORAGE_KEY, code);
  }, [code]);

  const runCode = () => {
    if (!code.trim()) {
      setHasError(false);
      setOutput('Nothing to run. Write Python code in main.py first.');
      return;
    }
    setRunning(true);
    setHasError(false);
    window.setTimeout(() => {
      try {
        const result = executePythonScript(code);
        setHasError(false);
        setOutput(result);
      } catch (err: unknown) {
        setHasError(true);
        setOutput(err instanceof Error ? err.message : 'Python syntax error');
      } finally {
        setRunning(false);
      }
    }, 120);
  };

  const handleCopy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const lineCount = code ? code.split('\n').length : 0;

  return (
    <div className="h-full flex flex-col bg-zinc-950 text-zinc-100 font-mono text-xs overflow-hidden">
      {/* Toolbar */}
      <div className="h-11 px-3 @sm:px-4 border-b border-zinc-800 flex items-center justify-between gap-2 bg-zinc-900 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center font-bold shrink-0">
            <Code2 size={15} />
          </div>
          <span className="font-sans text-xs @sm:text-sm font-bold tracking-tight text-zinc-100 truncate">
            Python Playground
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!code}
            title="Copy code"
            className="h-8 px-2.5 text-xs font-sans font-medium border border-zinc-700 hover:border-amber-500 disabled:opacity-40 rounded-[2px] flex items-center gap-1.5 text-zinc-300 transition-colors duration-100 cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
            <span className="hidden @sm:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCode('');
              setOutput('');
              setHasError(false);
            }}
            disabled={!code && !output}
            title="Clear workspace"
            className="h-8 px-2.5 text-xs font-sans font-medium border border-zinc-700 hover:border-red-500 disabled:opacity-40 rounded-[2px] flex items-center gap-1.5 text-zinc-300 transition-colors duration-100 cursor-pointer whitespace-nowrap"
          >
            <Trash2 size={12} />
            <span className="hidden @sm:inline">Clear</span>
          </button>
          <button
            type="button"
            onClick={runCode}
            disabled={running}
            className="h-8 px-3 @sm:px-3.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-sans font-semibold text-xs rounded-[2px] flex items-center gap-1.5 transition-colors duration-100 cursor-pointer whitespace-nowrap"
          >
            <Play size={12} fill="currentColor" />
            <span>{running ? 'Running...' : 'Run Python'}</span>
          </button>
        </div>
      </div>

      {/* Split Editor & Console Workspace */}
      <div className="flex-1 flex flex-col @lg:flex-row min-h-0">
        {/* Code Editor */}
        <div className="flex-1 flex flex-col min-h-[140px] border-b @lg:border-b-0 @lg:border-r border-zinc-800">
          <div className="px-3.5 py-1.5 bg-zinc-900/80 border-b border-zinc-800 text-[11px] text-zinc-400 flex items-center justify-between shrink-0">
            <span>main.py</span>
            <span className="tabular-nums text-zinc-500">
              {lineCount} {lineCount === 1 ? 'line' : 'lines'}
            </span>
          </div>
          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                const el = e.currentTarget;
                const start = el.selectionStart;
                const end = el.selectionEnd;
                const next = code.slice(0, start) + '    ' + code.slice(end);
                setCode(next);
                window.requestAnimationFrame(() => {
                  el.selectionStart = start + 4;
                  el.selectionEnd = start + 4;
                });
              }
            }}
            placeholder="# Write your Python code here..."
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            className="flex-1 p-3 @sm:p-4 bg-zinc-950 text-amber-300 placeholder:text-zinc-600 font-mono text-xs @sm:text-[13px] resize-none focus:outline-none leading-relaxed select-text"
          />
        </div>

        {/* Console Output */}
        <div className="h-36 @sm:h-44 @lg:h-auto @lg:w-80 @xl:w-96 flex flex-col min-h-0 bg-black shrink-0">
          <div className="px-3.5 py-1.5 bg-zinc-900 border-b border-zinc-800 text-[11px] text-zinc-400 flex items-center justify-between shrink-0">
            <span className="flex items-center gap-1.5 font-sans font-medium">
              <Terminal size={12} className="text-amber-500" />
              <span>Console Output</span>
            </span>
            {output && (
              <button
                type="button"
                onClick={() => {
                  setOutput('');
                  setHasError(false);
                }}
                className="text-[11px] font-sans text-zinc-400 hover:text-white cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <pre
            className={`flex-1 p-3.5 font-mono text-xs overflow-y-auto whitespace-pre-wrap select-text leading-relaxed ${
              hasError ? 'text-red-400' : output ? 'text-emerald-400' : 'text-zinc-500 font-sans'
            }`}
          >
            {output || 'Run your script to inspect stdout output here.'}
          </pre>
        </div>
      </div>
    </div>
  );
}
