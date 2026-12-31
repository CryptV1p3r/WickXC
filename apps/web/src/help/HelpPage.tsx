import { Search } from 'lucide-react';
import { Fragment, useDeferredValue, useRef, useState, type ReactNode } from 'react';

import { ShortcutLists, shortcutsThat } from '../shell/QuickDialogs.tsx';
import { cn } from '../ui/cn.ts';
import { CopyLine } from '../ui/CopyLine.tsx';
import { onPhone } from '../ui/phone.ts';
import { findTopics, mentions, textOf, type HelpAction, type Topic } from './topics.ts';

const README = 'https://github.com/CryptV1p3r/WickXC#readme';
const KEYS = { id: 'keys', title: 'Keyboard shortcuts' };

interface HelpPageProps {
  /** Opens what an answer is about. */
  onAction: (action: HelpAction) => void;
}

/**
 * The page behind the `?`: the tour, a short answer for each thing people do here with a button
 * that opens it, what to do when something breaks, and the keyboard. The search goes through all
 * of it.
 */
export function HelpPage({ onAction }: HelpPageProps) {
  const phone = onPhone();
  const [typed, setTyped] = useState('');
  const query = useDeferredValue(typed);
  const page = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== '';
  const groups = findTopics(query, phone);
  const inKeys = (text: string) => !searching || mentions(`${KEYS.title} ${text}`, query);
  // A phone has no keyboard to press them on.
  const keys = !phone && shortcutsThat(inKeys) > 0;
  const sections = [...groups, ...(keys ? [KEYS] : [])];
  const goTo = (id: string) => page.current?.querySelector(`[data-group="${id}"]`)?.scrollIntoView({ block: 'start' });

  return (
    <div ref={page} data-testid="help-page" className="@container h-full overflow-y-auto bg-canvas">
      <div className="mx-auto max-w-[1240px] px-6 pt-10 pb-24 phone:px-5 phone:pt-2 phone:pb-10 @[1000px]:px-12">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-[32px] leading-tight font-semibold tracking-[-0.01em] text-ink phone:hidden">Help</h1>
          <form role="search" className="relative w-full @[760px]:w-[420px]" onSubmit={(e) => e.preventDefault()}>
            <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ink-muted" strokeWidth={1.6} />
            <input
              data-testid="help-search"
              aria-label="Search the help"
              placeholder="What do you want to do?"
              // People come here with a question; on a phone the keyboard would cover the answers.
              autoFocus={!phone}
              className="h-11 w-full rounded-full bg-strip pr-4 pl-12 text-[16px] text-ink outline-none! placeholder:text-ink-muted"
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                // What is found stands at the top.
                page.current?.scrollTo({ top: 0 });
              }}
            />
          </form>
        </div>

        {!searching && (
          <section aria-label="Tour" className="mt-7 flex flex-wrap items-center gap-x-8 gap-y-4 rounded-2xl bg-panel-raised px-6 py-5 phone:mt-4 phone:px-5">
            <p className="min-w-0 flex-[1_1_320px] text-[15px] leading-relaxed text-ink">New here? Pick a market, add an indicator and place a paper trade, step by step on the app itself.</p>
            <button type="button" data-testid="help-tour" className="h-9 rounded-md bg-accent px-4 text-[14px] font-medium text-canvas hover:bg-accent-strong phone:h-11 phone:w-full phone:text-[16px]" onClick={() => onAction('tour')}>
              Take the tour
            </button>
          </section>
        )}

        <div className="mt-8 flex flex-col gap-x-14 gap-y-7 phone:mt-5 phone:gap-y-6 @[900px]:flex-row">
          <nav aria-label="Topics" className={cn('no-scrollbar -mx-5 flex shrink-0 gap-1.5 overflow-x-auto px-5 @[900px]:sticky @[900px]:top-8 @[900px]:mx-0 @[900px]:w-[210px] @[900px]:flex-col @[900px]:gap-0.5 @[900px]:self-start @[900px]:px-0', searching && '@max-[900px]:hidden')}>
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                data-testid={`help-go-${s.id}`}
                className="h-9 shrink-0 rounded-md bg-panel-raised px-3 text-left text-[14px] whitespace-nowrap text-ink hover:bg-panel-hover phone:rounded-full phone:px-4 phone:text-[15px] @[900px]:-ml-3 @[900px]:bg-transparent @[900px]:text-ink-muted @[900px]:hover:bg-panel-raised @[900px]:hover:text-ink"
                onClick={() => goTo(s.id)}
              >
                {s.title}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1">
            {sections.length === 0 && (
              <p data-testid="help-none" className="py-10 text-[15px] text-ink-muted">
                No answer mentions “{query.trim()}”. Try one shorter word, or read the{' '}
                <a className="text-accent underline underline-offset-3" href={README} target="_blank" rel="noreferrer">
                  README
                </a>
                .
              </p>
            )}
            {groups.map((group) => (
              <Section key={group.id} id={group.id} title={group.title}>
                {group.topics.map((topic) => (
                  <Answer key={topic.id} topic={topic} phone={phone} onAction={onAction} />
                ))}
              </Section>
            ))}
            {keys && (
              <Section id={KEYS.id} title={KEYS.title}>
                <ShortcutLists match={inKeys} className="border-t border-panel-edge pt-4 @[640px]:grid-cols-2 @[1180px]:grid-cols-3" />
              </Section>
            )}
            {!searching && (
              <p className="mt-12 text-[14px] leading-relaxed text-ink-muted">
                The{' '}
                <a className="text-accent underline underline-offset-3" href={README} target="_blank" rel="noreferrer">
                  README
                </a>{' '}
                has what you do not find here, such as the command line and the settings of the order server.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-group={id} aria-label={title} className="scroll-mt-6 not-first:mt-12 phone:not-first:mt-9">
      <h2 className="pb-3 text-[20px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function Answer({ topic, phone, onAction }: { topic: Topic; phone: boolean; onAction: (action: HelpAction) => void }) {
  const { action, command } = topic;
  return (
    <article data-testid="help-topic" data-topic={topic.id} className="grid gap-x-8 gap-y-1.5 border-t border-panel-edge py-4 @[640px]:grid-cols-[minmax(0,200px)_minmax(0,1fr)]">
      <h3 className="text-[15px] leading-snug font-medium text-ink phone:text-[16px]">{topic.title}</h3>
      <div className="max-w-[68ch]">
        <p className="text-[14.5px] leading-relaxed text-ink-muted phone:text-[15px]">
          <Marked text={textOf(topic, phone)} />
        </p>
        {command !== undefined && <CopyLine command={command} className="mt-2.5 max-w-[420px]" />}
        {action !== undefined && (
          <button
            type="button"
            data-testid="help-open"
            className="mt-3 h-8 rounded-md bg-panel-raised px-3 text-[14px] text-ink hover:bg-panel-hover phone:h-10 phone:px-4 phone:text-[15px]"
            onClick={() => onAction(action.run)}
          >
            {action.label}
          </button>
        )}
      </div>
    </article>
  );
}

/** Text in which what stands between backticks is a key, a command or something to type. */
function Marked({ text }: { text: string }) {
  return text.split('`').map((part, i) =>
    i % 2 === 0 ? (
      <Fragment key={i}>{part}</Fragment>
    ) : (
      <kbd key={i} className="rounded bg-panel-raised px-1.5 py-px font-sans text-[0.95em] break-words text-ink">
        {part}
      </kbd>
    ),
  );
}
