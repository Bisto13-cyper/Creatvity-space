import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../core/types';
import {
  buildQuizDeck,
  gradeSrs,
  isDue,
  loadSrsLadder,
  loadSrsStore,
  matchAnswer,
  saveSrsLadder,
  saveSrsStore,
  shuffleDeck,
  srsKey,
  srsStateName,
  DEFAULT_SRS_LADDER,
  type QuizCard,
  type SrsGrade,
  type SrsRecord,
} from '../core/quiz';

/**
 * 🎓 Quiz Mode: full-overlay study session over the deck core/quiz.ts
 * builds from this project (authored object quizzes + auto-generated
 * cards). Start screen picks scope/mode/shuffle and edits the SRS
 * interval ladder; the session flips/answers cards, grades them
 * Again/Hard/Good/Easy (persisted per grade to the SRS store), and
 * re-queues missed cards later in the same session; a summary closes
 * the loop. Keyboard: Esc closes, Space flips / grades Good-or-Again
 * and advances once revealed, 1–4 pick a choice before reveal and
 * grade after it (A/H/G/E also grade), Enter checks a fill-blank.
 */

export type QuizModeFilter = 'all' | 'due' | 'new';
type QuizScope = 'page' | 'project';
type Phase = 'start' | 'session' | 'summary';

interface Props {
  project: Project;
  pageId: string;
  onClose: () => void;
  onLoadSample: () => void;
  /** Optional starting filter (the "Review due" command opens on 'due'). */
  initialMode?: QuizModeFilter;
}

const GRADES: { grade: SrsGrade; label: string; key: string; hint: string }[] = [
  { grade: 'again', label: 'Again', key: '1 / A', hint: 'Forgot it — see it again soon' },
  { grade: 'hard', label: 'Hard', key: '2 / H', hint: 'Recalled with effort' },
  { grade: 'good', label: 'Good', key: '3 / G', hint: 'Recalled it' },
  { grade: 'easy', label: 'Easy', key: '4 / E', hint: 'Too easy — stretch the interval' },
];

const KIND_LABEL: Record<QuizCard['kind'], string> = {
  flashcard: '🃏 Flashcard',
  choice: '🔘 Multiple choice',
  'fill-blank': '✏️ Fill in the blank',
};

const MAX_REQUEUES = 3;

function sourceLabel(source: QuizCard['source']): string {
  const raw = String(source);
  const known: Record<string, string> = {
    authored: 'Authored on objects',
    toggle: 'Toggle reveals',
    structure: 'Structures',
    note: 'Notes & note pages',
  };
  return known[raw] ?? raw.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

function safeLoadStore(): Record<string, SrsRecord> {
  try {
    return loadSrsStore() ?? {};
  } catch {
    return {};
  }
}

function safeLoadLadder(): number[] {
  try {
    const ladder = loadSrsLadder();
    return Array.isArray(ladder) && ladder.length > 0 ? ladder : [...DEFAULT_SRS_LADDER];
  } catch {
    return [...DEFAULT_SRS_LADDER];
  }
}

export function QuizMode({ project, pageId, onClose, onLoadSample, initialMode = 'all' }: Props) {
  const [phase, setPhase] = useState<Phase>('start');
  const [scope, setScope] = useState<QuizScope>('project');
  const [mode, setMode] = useState<QuizModeFilter>(initialMode);
  const [shuffle, setShuffle] = useState(true);
  const [ladder, setLadder] = useState<number[]>(safeLoadLadder);
  const [ladderInput, setLadderInput] = useState(() => safeLoadLadder().join(', '));
  const [ladderMsg, setLadderMsg] = useState<string | null>(null);
  const [srsStore, setSrsStore] = useState<Record<string, SrsRecord>>(safeLoadStore);

  /* Session state. `queue` is the presentation order including re-queued
     repeats; `pos` is the current presentation index. */
  const [queue, setQueue] = useState<QuizCard[]>([]);
  const [sessionCards, setSessionCards] = useState<QuizCard[]>([]);
  const [pos, setPos] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [fillInput, setFillInput] = useState('');
  const [fillCorrect, setFillCorrect] = useState<boolean | null>(null);
  const [hintShown, setHintShown] = useState(false);
  const [hintUsedIds, setHintUsedIds] = useState<string[]>([]);
  const [firstOutcome, setFirstOutcome] = useState<Record<string, boolean>>({});
  const [lastGrade, setLastGrade] = useState<Record<string, SrsGrade>>({});
  const [wrongIds, setWrongIds] = useState<string[]>([]);
  const [requeueCounts, setRequeueCounts] = useState<Record<string, number>>({});
  const fillRef = useRef<HTMLInputElement | null>(null);

  const deck = useMemo(
    () => buildQuizDeck(project, scope, pageId),
    [project, scope, pageId],
  );

  const recordOf = (card: QuizCard): SrsRecord | undefined =>
    srsStore[srsKey(project.id, card.id)];

  const now = Date.now();
  /* Core semantics: new cards (no SRS record) are always due, so the
     due queue includes them; New only narrows to just those. */
  const dueCards = deck.filter((card) => isDue(recordOf(card), now));
  const newCards = deck.filter((card) => recordOf(card) === undefined);
  const filtered =
    mode === 'due' ? dueCards : mode === 'new' ? newCards : deck;

  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const card of filtered) {
      const label = sourceLabel(card.source);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
    // filtered is rebuilt each render; key on its identity inputs instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck, mode, srsStore, project.id]);

  const card: QuizCard | undefined = queue[pos];

  /* Choices are shuffled per presentation so the authored position of
     the answer never leaks. */
  const displayChoices = useMemo(() => {
    if (!card || card.kind !== 'choice' || !card.choices) return [];
    const choices = [...card.choices];
    for (let i = choices.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [choices[i], choices[j]] = [choices[j], choices[i]];
    }
    return choices;
    // Re-shuffle per presentation (pos), not per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, pos, phase]);

  const answerCorrect: boolean | null =
    !card || !revealed
      ? null
      : card.kind === 'choice'
        ? selectedChoice !== null && selectedChoice === card.answer
        : card.kind === 'fill-blank'
          ? fillCorrect
          : null; // flashcards are self-graded

  const startSession = (cards: QuizCard[]) => {
    if (cards.length === 0) return;
    setSessionCards(cards);
    setQueue(shuffle ? shuffleDeck(cards) : [...cards]);
    setPos(0);
    setRevealed(false);
    setSelectedChoice(null);
    setFillInput('');
    setFillCorrect(null);
    setHintShown(false);
    setHintUsedIds([]);
    setFirstOutcome({});
    setLastGrade({});
    setWrongIds([]);
    setRequeueCounts({});
    setPhase('session');
  };

  const resetCardState = () => {
    setRevealed(false);
    setSelectedChoice(null);
    setFillInput('');
    setFillCorrect(null);
    setHintShown(false);
  };

  const pickChoice = (choice: string) => {
    if (!card || revealed) return;
    setSelectedChoice(choice);
    setRevealed(true);
  };

  const checkFill = () => {
    if (!card || revealed || fillInput.trim() === '') return;
    setFillCorrect(matchAnswer(fillInput, card.answer));
    setRevealed(true);
    fillRef.current?.blur();
  };

  const grade = (g: SrsGrade) => {
    if (!card || !revealed) return;
    const correct =
      card.kind === 'flashcard' ? g !== 'again' : answerCorrect === true;
    const missed = g === 'again' || (card.kind !== 'flashcard' && !correct);

    /* Persist SRS immediately, so Esc mid-session loses nothing. */
    const key = srsKey(project.id, card.id);
    const nextStore = {
      ...srsStore,
      [key]: gradeSrs(srsStore[key], g, Date.now(), ladder),
    };
    setSrsStore(nextStore);
    try {
      saveSrsStore(nextStore);
    } catch {
      /* storage full/unavailable: the session still continues */
    }

    if (!(card.id in firstOutcome)) {
      setFirstOutcome((cur) => ({ ...cur, [card.id]: correct }));
    }
    setLastGrade((cur) => ({ ...cur, [card.id]: g }));
    if (missed) {
      setWrongIds((cur) => (cur.includes(card.id) ? cur : [...cur, card.id]));
    }

    let nextQueue = queue;
    const requeues = requeueCounts[card.id] ?? 0;
    if (missed && requeues < MAX_REQUEUES) {
      /* Re-queue a couple of cards later (or at the end) so the retry
         is recall, not echo. */
      const insertAt = Math.min(queue.length, pos + 3);
      nextQueue = [...queue.slice(0, insertAt), card, ...queue.slice(insertAt)];
      setQueue(nextQueue);
      setRequeueCounts((cur) => ({ ...cur, [card.id]: requeues + 1 }));
    }

    resetCardState();
    if (pos + 1 >= nextQueue.length) {
      setPhase('summary');
    } else {
      setPos(pos + 1);
    }
  };

  /* Space/Enter once revealed: quick-grade Good (or Again when the
     answer was wrong) and move on. */
  const quickGrade = () => {
    if (!card || !revealed) return;
    grade(card.kind !== 'flashcard' && answerCorrect === false ? 'again' : 'good');
  };

  /* Focus the fill-blank input when its card arrives. */
  useEffect(() => {
    if (phase === 'session' && card?.kind === 'fill-blank' && !revealed) {
      fillRef.current?.focus();
    }
  }, [phase, card?.id, pos, revealed]);

  /* Keyboard. State-aware: 1–4 pick choices before reveal, grade after;
     typing in an input keeps its keys (Enter in the fill input checks). */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      const el = document.activeElement;
      const typing =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (phase !== 'session' || !card) return;

      if (!revealed) {
        if (card.kind === 'flashcard' && (e.code === 'Space' || e.key === 'Enter')) {
          e.preventDefault();
          setRevealed(true);
        } else if (card.kind === 'choice' && ['1', '2', '3', '4'].includes(e.key)) {
          const choice = displayChoices[Number(e.key) - 1];
          if (choice !== undefined) {
            e.preventDefault();
            pickChoice(choice);
          }
        } else if (card.kind === 'fill-blank' && e.key === 'Enter') {
          e.preventDefault();
          checkFill();
        }
        return;
      }

      /* Revealed: grading keys. */
      const byNumber: Record<string, SrsGrade> = {
        '1': 'again', '2': 'hard', '3': 'good', '4': 'easy',
      };
      const byLetter: Record<string, SrsGrade> = {
        a: 'again', h: 'hard', g: 'good', e: 'easy',
      };
      const g = byNumber[e.key] ?? byLetter[e.key.toLowerCase()];
      if (g) {
        e.preventDefault();
        grade(g);
      } else if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        quickGrade();
      }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  });

  const saveLadder = () => {
    const parsed = ladderInput
      .split(/[,\s]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map(Number);
    const valid =
      parsed.length >= 1 &&
      parsed.length <= 8 &&
      parsed.every((n) => Number.isInteger(n) && n >= 1 && n <= 3650) &&
      parsed.every((n, i) => i === 0 || n > parsed[i - 1]);
    if (!valid) {
      setLadderMsg('Use increasing whole days, e.g. 1, 3, 7, 14, 30 (max 8 steps).');
      return;
    }
    try {
      const stored = saveSrsLadder(parsed);
      setLadder(stored);
      setLadderInput(stored.join(', '));
      setLadderMsg(`Saved — reviews now land after ${parsed.join(', ')} days.`);
    } catch {
      setLadderMsg('Applied for this session (storage unavailable).');
    }
  };

  const pageName =
    project.pages.find((pg) => pg.id === pageId)?.name ?? 'this page';

  const header = (
    <div className="quiz-head">
      <h2>🎓 Quiz Mode</h2>
      <span className="quiz-head-project" title={project.name}>{project.name}</span>
      <button
        className="btn quiz-close"
        onClick={onClose}
        title="Close quiz (Esc) — grades are already saved"
        aria-label="Close quiz"
      >
        ✕
      </button>
    </div>
  );

  let body: React.ReactNode;

  if (phase === 'start') {
    body = (
      <div className="quiz-start">
        <div className="quiz-controls">
          <div className="quiz-control">
            <span className="field-label">Scope</span>
            <div className="quiz-segmented" role="group" aria-label="Quiz scope">
              <button
                className={scope === 'page' ? 'is-active' : ''}
                aria-pressed={scope === 'page'}
                onClick={() => setScope('page')}
              >
                This page
              </button>
              <button
                className={scope === 'project' ? 'is-active' : ''}
                aria-pressed={scope === 'project'}
                onClick={() => setScope('project')}
              >
                Whole project
              </button>
            </div>
            <span className="muted small">
              {scope === 'page' ? `Cards from “${pageName}”` : 'Cards from every page'}
            </span>
          </div>

          <div className="quiz-control">
            <span className="field-label">Cards</span>
            <div className="quiz-segmented" role="group" aria-label="Which cards">
              <button
                className={mode === 'all' ? 'is-active' : ''}
                aria-pressed={mode === 'all'}
                onClick={() => setMode('all')}
              >
                All cards ({deck.length})
              </button>
              <button
                className={mode === 'due' ? 'is-active' : ''}
                aria-pressed={mode === 'due'}
                onClick={() => setMode('due')}
              >
                Review due ({dueCards.length})
              </button>
              <button
                className={mode === 'new' ? 'is-active' : ''}
                aria-pressed={mode === 'new'}
                onClick={() => setMode('new')}
              >
                New only ({newCards.length})
              </button>
            </div>
            <label className="quiz-toggle">
              <input
                type="checkbox"
                checked={shuffle}
                onChange={(e) => setShuffle(e.target.checked)}
              />
              Shuffle order
            </label>
          </div>
        </div>

        {filtered.length > 0 ? (
          <p className="quiz-source-counts" aria-label="Cards by source">
            {sourceCounts.map(([label, count]) => (
              <span key={label} className="quiz-source-chip">
                {label} · {count}
              </span>
            ))}
          </p>
        ) : deck.length === 0 ? (
          <div className="quiz-empty">
            <p>
              <strong>No quiz cards here yet.</strong> Select any object and
              open <strong>🎓 Quiz</strong> in the inspector to author a
              flashcard, multiple-choice, or fill-in-the-blank question on
              it. Cards are also auto-generated from toggle-reveal
              structures, other structures' items, and note headings —
              build the explanation, and the quiz follows.
            </p>
            <button className="btn quiz-sample-btn" onClick={onLoadSample}>
              🇩🇪 Load German A1 sample quiz
            </button>
            <p className="muted small">
              Replaces the open project (a snapshot of the current one is
              taken first, like Load sample) and opens its quiz.
            </p>
          </div>
        ) : (
          <div className="quiz-empty">
            <p>
              {mode === 'due'
                ? '🎉 Nothing is due right now — every reviewed card is still inside its interval. Try All cards for extra practice.'
                : 'No new cards in this scope — everything here has been reviewed at least once. Try Review due or All cards.'}
            </p>
          </div>
        )}

        <div className="quiz-ladder">
          <span className="field-label">Spaced repetition intervals</span>
          <p className="muted small">
            After a Good/Easy grade a card returns in{' '}
            {ladder.map((d) => `${d}d`).join(' → ')}. Again brings it back
            at the first step.
          </p>
          <div className="quiz-ladder-row">
            <input
              className="text-input quiz-ladder-input"
              value={ladderInput}
              onChange={(e) => setLadderInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveLadder();
              }}
              aria-label="SRS interval ladder in days, comma separated"
              placeholder="1, 3, 7, 14, 30"
              inputMode="numeric"
            />
            <button className="btn" onClick={saveLadder}>Save intervals</button>
            <button
              className="btn"
              onClick={() => {
                setLadderInput(DEFAULT_SRS_LADDER.join(', '));
                setLadderMsg(null);
              }}
              title="Reset the input to the default 1, 3, 7, 14, 30 ladder"
            >
              Default
            </button>
          </div>
          {ladderMsg && <p className="muted small" role="status">{ladderMsg}</p>}
        </div>

        <button
          className="btn quiz-start-btn"
          disabled={filtered.length === 0}
          onClick={() => startSession(filtered)}
          autoFocus={filtered.length > 0}
        >
          ▶ Start — {filtered.length} card{filtered.length === 1 ? '' : 's'}
        </button>
      </div>
    );
  } else if (phase === 'session' && card) {
    const progress = queue.length > 0 ? (pos / queue.length) * 100 : 0;
    const isRequeue = (requeueCounts[card.id] ?? 0) > 0 && card.id in firstOutcome;
    body = (
      <div className="quiz-session">
        <div className="quiz-progress-row">
          <span className="quiz-counter">
            Card {pos + 1} of {queue.length}
            {isRequeue ? ' · retry' : ''}
          </span>
          <span className="quiz-card-meta">
            {KIND_LABEL[card.kind]} · {sourceLabel(card.source)} · {card.pageName}
          </span>
        </div>
        <div
          className="quiz-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={queue.length}
          aria-valuenow={pos}
          aria-label="Quiz progress"
        >
          <div className="quiz-progress-fill" style={{ width: `${progress}%` }} />
        </div>

        {card.kind === 'flashcard' ? (
          <div
            className={`quiz-flip ${revealed ? 'is-flipped' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={revealed ? 'Answer shown' : 'Flashcard — activate or press Space to flip'}
            onClick={() => {
              if (!revealed) setRevealed(true);
            }}
          >
            <div className="quiz-flip-inner">
              <div className="quiz-card quiz-flip-face quiz-flip-front">
                <p className="quiz-question" dir="auto">{card.question}</p>
                <span className="muted small">Click or press Space to flip</span>
              </div>
              <div className="quiz-card quiz-flip-face quiz-flip-back">
                <span className="field-label">Answer</span>
                <p className="quiz-answer" dir="auto">{card.answer}</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="quiz-card">
            <p className="quiz-question" dir="auto">{card.question}</p>
            {card.kind === 'choice' && (
              <div className="quiz-choices">
                {displayChoices.map((choice, i) => {
                  const isAnswer = choice === card.answer;
                  const isPicked = selectedChoice === choice;
                  const state = !revealed
                    ? ''
                    : isAnswer
                      ? 'is-correct'
                      : isPicked
                        ? 'is-wrong'
                        : 'is-dimmed';
                  return (
                    <button
                      key={`${i}-${choice}`}
                      className={`quiz-choice ${state}`}
                      disabled={revealed}
                      onClick={() => pickChoice(choice)}
                      aria-label={`Choice ${i + 1}: ${choice}`}
                    >
                      <span className="quiz-choice-key">{i + 1}</span>
                      <span dir="auto">{choice}</span>
                      {revealed && isAnswer && <span aria-hidden="true">✓</span>}
                      {revealed && isPicked && !isAnswer && <span aria-hidden="true">✗</span>}
                    </button>
                  );
                })}
              </div>
            )}
            {card.kind === 'fill-blank' && (
              <form
                className="quiz-fill"
                onSubmit={(e) => {
                  e.preventDefault();
                  checkFill();
                }}
              >
                <input
                  ref={fillRef}
                  className={`text-input quiz-fill-input ${
                    revealed ? (fillCorrect ? 'is-correct' : 'is-wrong') : ''
                  }`}
                  value={fillInput}
                  disabled={revealed}
                  onChange={(e) => setFillInput(e.target.value)}
                  placeholder="Type your answer…"
                  aria-label="Your answer"
                  dir="auto"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                />
                {!revealed && (
                  <button
                    type="submit"
                    className="btn quiz-check-btn"
                    disabled={fillInput.trim() === ''}
                  >
                    Check ⏎
                  </button>
                )}
              </form>
            )}
            {revealed && card.kind !== 'choice' && (
              <p
                className={`quiz-feedback ${answerCorrect ? 'is-correct' : 'is-wrong'}`}
                role="status"
              >
                {answerCorrect ? (
                  <>✓ Correct — <span dir="auto">{card.answer}</span></>
                ) : (
                  <>
                    ✗ Not quite. Correct answer:{' '}
                    <strong dir="auto">{card.answer}</strong>
                  </>
                )}
              </p>
            )}
            {revealed && card.kind === 'choice' && (
              <p
                className={`quiz-feedback ${answerCorrect ? 'is-correct' : 'is-wrong'}`}
                role="status"
              >
                {answerCorrect ? (
                  <>✓ Correct!</>
                ) : (
                  <>
                    ✗ Not quite — the answer is{' '}
                    <strong dir="auto">{card.answer}</strong>.
                  </>
                )}
              </p>
            )}
          </div>
        )}

        {card.hint && !revealed && !hintShown && (
          <button
            className="btn quiz-hint-btn"
            onClick={() => {
              setHintShown(true);
              setHintUsedIds((cur) =>
                cur.includes(card.id) ? cur : [...cur, card.id],
              );
            }}
          >
            💡 Hint
          </button>
        )}
        {card.hint && hintShown && (
          <p className="quiz-hint" dir="auto">💡 {card.hint}</p>
        )}

        {revealed && card.explanation && (
          <p className="quiz-explanation" dir="auto">{card.explanation}</p>
        )}

        {revealed ? (
          <div className="quiz-grading">
            <span className="field-label">
              How well did you know it?
              {hintUsedIds.includes(card.id) ? ' (hint used)' : ''}
            </span>
            <div className="quiz-grade-row">
              {GRADES.map(({ grade: g, label, key, hint }) => (
                <button
                  key={g}
                  className={`quiz-grade is-${g}`}
                  onClick={() => grade(g)}
                  title={`${hint} (${key})`}
                >
                  <span className="quiz-grade-label">{label}</span>
                  <span className="quiz-grade-key">{key}</span>
                </button>
              ))}
            </div>
            <span className="muted small">
              Space grades {card.kind !== 'flashcard' && answerCorrect === false ? 'Again' : 'Good'} and moves on ·
              missed cards return later in this session
            </span>
          </div>
        ) : (
          <p className="muted small quiz-keys-hint">
            {card.kind === 'flashcard'
              ? 'Space flips · then 1–4 or A/H/G/E grade'
              : card.kind === 'choice'
                ? 'Keys 1–4 answer · then 1–4 or A/H/G/E grade'
                : 'Enter checks (accents and capitalization are forgiven) · then 1–4 or A/H/G/E grade'}
            {' · Esc closes'}
          </p>
        )}
      </div>
    );
  } else {
    /* Summary */
    const total = sessionCards.length;
    const firstCorrect = Object.values(firstOutcome).filter(Boolean).length;
    const score = total > 0 ? Math.round((firstCorrect / total) * 100) : 0;
    const gradeCounts: Record<SrsGrade, number> = {
      again: 0, hard: 0, good: 0, easy: 0,
    };
    for (const g of Object.values(lastGrade)) gradeCounts[g] += 1;
    const stateCounts = { mastered: 0, review: 0, learning: 0 };
    for (const c of sessionCards) {
      const state = srsStateName(srsStore[srsKey(project.id, c.id)]);
      if (state !== 'new') stateCounts[state] += 1;
    }
    const wrongCards = sessionCards.filter((c) => wrongIds.includes(c.id));
    body = (
      <div className="quiz-summary">
        <p className="quiz-score" aria-label={`Score ${score} percent`}>
          {score}%
        </p>
        <p className="quiz-summary-line">
          {firstCorrect} of {total} correct on the first try
          {hintUsedIds.length > 0
            ? ` · 💡 hint used on ${hintUsedIds.length}`
            : ''}
        </p>
        <div className="quiz-grade-counts">
          {GRADES.map(({ grade: g, label }) => (
            <span key={g} className={`quiz-grade-chip is-${g}`}>
              {label} · {gradeCounts[g]}
            </span>
          ))}
        </div>
        <p className="muted">
          🏆 {stateCounts.mastered} mastered · 🔁 {stateCounts.review} in
          review · 🌱 {stateCounts.learning} learning — intervals climb{' '}
          {ladder.join(' → ')} days as grades improve.
        </p>
        <div className="quiz-summary-actions">
          <button className="btn quiz-start-btn" onClick={() => startSession(sessionCards)} autoFocus>
            ↻ Restart
          </button>
          <button
            className="btn"
            disabled={wrongCards.length === 0}
            onClick={() => startSession(wrongCards)}
            title={
              wrongCards.length === 0
                ? 'Nothing was missed this session'
                : 'Run only the cards missed this session'
            }
          >
            🔁 Review wrong only ({wrongCards.length})
          </button>
          <button className="btn" onClick={() => setPhase('start')}>
            Change setup
          </button>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="quiz-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Quiz Mode"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="quiz-sheet">
        {header}
        {body}
      </div>
    </div>
  );
}
