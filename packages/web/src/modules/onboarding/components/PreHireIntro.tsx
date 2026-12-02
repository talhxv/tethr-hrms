import { IconArrowRight } from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { useTheme } from '../../../providers/theme/useTheme';

import { ObjectiveMarker } from './ObjectiveMarker';

type Beat = {
  readonly key: string;
  // How long the beat holds before moving on; null waits for the person.
  readonly holdMs: number | null;
  readonly render: () => ReactNode;
};

const EXIT_MS = 420;
const FINISH_MS = 700;

const storageKey = (caseId: string): string => `tethr.prehire-intro.v1.${caseId}`;

/** Whether this person has already seen the welcome intro on this device. */
export const introSeen = (caseId: string): boolean => {
  try {
    return window.localStorage.getItem(storageKey(caseId)) === 'seen';
  } catch {
    return false;
  }
};

const markIntroSeen = (caseId: string): void => {
  try {
    window.localStorage.setItem(storageKey(caseId), 'seen');
  } catch {
    // Storage blocked (private window): the intro simply plays again next time.
  }
};

// The last word of a title, highlighted: "Data analyst." -> Data <accent>analyst.</accent>
const accentLastWord = (text: string): ReactNode => {
  const words = text.trim().split(/\s+/);
  const last = words.pop() ?? '';
  return (
    <>
      {words.length > 0 ? `${words.join(' ')} ` : ''}
      <span className="intro-accent">{last}.</span>
    </>
  );
};

const STEPS = ['Accept your offer', 'Fill in your details', 'Sign your contract'] as const;

/**
 * The first-visit welcome for a pre-hire: one short line at a time over a
 * quiet page, then it lifts away to reveal the portal. Advances on its own,
 * or on click / Enter / →; Escape or "Skip intro" ends it.
 */
export const PreHireIntro = ({
  caseId,
  firstName,
  jobTitle,
  employerName,
  startDateLabel,
  nextStep,
  onDone,
}: {
  readonly caseId: string;
  readonly firstName: string;
  readonly jobTitle: string;
  readonly employerName: string;
  readonly startDateLabel: string;
  // The step the dashboard will mark as theirs to do next.
  readonly nextStep: { readonly name: string; readonly number: number };
  readonly onDone: () => void;
}) => {
  const { theme } = useTheme();
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const startRef = useRef<HTMLButtonElement>(null);
  const timers = useRef<number[]>([]);

  const clearTimers = (): void => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  };

  const finish = useCallback((): void => {
    clearTimers();
    markIntroSeen(caseId);
    setFinishing(true);
    timers.current.push(window.setTimeout(onDone, FINISH_MS));
  }, [caseId, onDone]);

  const beats: readonly Beat[] = [
    {
      key: 'welcome',
      holdMs: 3400,
      render: () => (
        <>
          <h1 className="intro-hero">
            Welcome, <span className="intro-accent">{firstName}.</span>
          </h1>
          <p className="intro-support intro-late">Let’s get you set up for a great first day.</p>
        </>
      ),
    },
    {
      key: 'role',
      holdMs: 3200,
      render: () => (
        <>
          <h1 className="intro-hero">{accentLastWord(jobTitle)}</h1>
          <p className="intro-support intro-late">
            At {employerName}, starting {startDateLabel}.
          </p>
        </>
      ),
    },
    {
      key: 'steps',
      holdMs: 4600,
      render: () => (
        <>
          <h1 className="intro-heading">Three simple steps</h1>
          <ol className="intro-steps">
            {STEPS.map((step, position) => (
              <li key={step} style={{ animationDelay: `${450 + position * 550}ms` }}>
                <span className="intro-step-number" aria-hidden="true">
                  {position + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="intro-support intro-footnote">About fifteen minutes in all. We handle the rest.</p>
        </>
      ),
    },
    {
      key: 'guidance',
      holdMs: 5200,
      render: () => (
        <>
          <h1 className="intro-hero intro-hero-md">
            One <span className="intro-accent">step</span> at a time.
          </h1>
          {/* A preview of their real next step, which then gets "marked" as the objective. */}
          <div className="intro-objective-card intro-late">
            <ObjectiveMarker />
            <span className="intro-objective-title">{nextStep.name}</span>
            <span className="intro-objective-meta">
              Step {nextStep.number} of 4
            </span>
          </div>
          <p className="intro-support intro-objective-note">Look for this marker. It always shows what to do next.</p>
        </>
      ),
    },
    {
      key: 'ready',
      holdMs: null,
      render: () => (
        <>
          <h1 className="intro-hero">
            Let’s <span className="intro-accent">begin.</span>
          </h1>
          <button className="intro-start intro-late" ref={startRef} type="button" onClick={() => finish()}>
            Start
            <IconArrowRight aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
          </button>
        </>
      ),
    },
  ];

  const advance = useCallback((): void => {
    if (leaving || finishing) return;
    if (index >= beats.length - 1) return;
    clearTimers();
    setLeaving(true);
    timers.current.push(
      window.setTimeout(() => {
        setIndex((current) => current + 1);
        setLeaving(false);
      }, EXIT_MS),
    );
  }, [beats.length, finishing, index, leaving]);

  // Hold each beat, then move on.
  const hold = beats[index]?.holdMs ?? null;
  useEffect(() => {
    if (hold === null || leaving || finishing) return undefined;
    const timer = window.setTimeout(advance, hold);
    return () => window.clearTimeout(timer);
  }, [advance, finishing, hold, index, leaving]);

  useEffect(() => {
    if (index === beats.length - 1) {
      const timer = window.setTimeout(() => startRef.current?.focus(), 600);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [beats.length, index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish();
      } else if (event.key === 'ArrowRight' || ((event.key === 'Enter' || event.key === ' ') && index < beats.length - 1)) {
        event.preventDefault();
        advance();
      }
    };
    // A click or tap anywhere (outside the buttons) moves on, like turning a page.
    const onClick = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest('button')) return;
      advance();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClick);
    };
  }, [advance, beats.length, finish, index]);

  useEffect(() => clearTimers, []);

  const beat = beats[index];
  const last = index === beats.length - 1;

  return (
    <div
      aria-label="Welcome to Tethr"
      aria-modal="true"
      className={`intro-overlay${finishing ? ' is-finishing' : ''}`}
      role="dialog"
    >
      {/* Tethr's chain (from the website manifesto): it moves on one link with each
          screen, linking up as the hire goes through. */}
      <div className="intro-chain" aria-hidden="true" style={{ '--intro-beat': index } as CSSProperties} />
      <header className="intro-bar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            T
          </div>
          <div>
            <div className="brand-name">Tethr</div>
            <div className="prehire-employer">Onboarding with {employerName}</div>
          </div>
        </div>
        {!last ? (
          <button className="intro-skip" type="button" onClick={finish}>
            Skip intro
          </button>
        ) : null}
      </header>

      <main className="intro-stage" aria-live="polite">
        {beat ? (
          <div className={`intro-beat${leaving ? ' is-leaving' : ''}`} key={beat.key}>
            {beat.render()}
          </div>
        ) : null}
      </main>

      <ol className="intro-dots" aria-label={`Step ${index + 1} of ${beats.length}`}>
        {beats.map((item, position) => (
          <li className={position === index ? 'is-current' : position < index ? 'is-past' : ''} key={item.key} />
        ))}
      </ol>
    </div>
  );
};
