/**
 * Keeps an error in one part of the page from taking down the rest: the part says that it stopped
 * and can be opened again, while the charts, the prices and the orders go on.
 *
 * Without one, React takes the whole page away. Where to put one:
 *
 * - What a component throws while it closes reaches a boundary that stays, never one that goes away
 *   with it. A place that shows changing things (the side panel, the dock, the charts) therefore has
 *   one around it that is always there, and closing its contents happens inside.
 * - Such an error comes just after something else opened in that place. So whatever breaks right after
 *   it opened is opened once more, unseen, and only the second failure is shown. Later nothing opens
 *   again by itself: an order ticket that comes back empty would not be noticed.
 * - A boundary does not catch what the component that renders it throws. Children that work something
 *   out are given as a function, which runs inside.
 */

import { Check, ChevronRight, Copy, RotateCw, TriangleAlert } from 'lucide-react';
import { Component, useState, type ErrorInfo, type ReactNode } from 'react';

import { cn } from './cn.ts';
import { EMPTY_ACTION } from './EmptyState.tsx';
import { reportOf, sameKeys, type Report } from './stopped.ts';

/** What breaks this soon after it opened is opened once more. */
const OPENING_MS = 1_000;

const NO_KEYS: readonly unknown[] = [];

interface Props {
  /** The part, as the message names it: "Risk cockpit stopped working". */
  name: string;
  children: ReactNode | (() => ReactNode);
  /** What the part shows. When one of these changes, a part that stopped opens again by itself. */
  resetOn?: readonly unknown[];
  /** What stands in its place: `panel` fills it, `bar` is one line, `icon` one button, `none` nothing (a window, which closes). */
  view?: 'panel' | 'bar' | 'icon' | 'none';
  /** What still works, after the title. */
  hint?: string;
  /** Classes of what stands in its place. */
  className?: string;
  /** Hears that the part stopped. */
  onStop?: () => void;
}

interface State {
  stopped: boolean;
  /** What is known about it, once React has told. */
  report: Report | null;
  /** The user opened it again and it broke again. */
  again: boolean;
}

const WORKING: State = { stopped: false, report: null, again: false };

export class ErrorBoundary extends Component<Props, State> {
  override state: State = WORKING;
  private openedAt = 0;
  /** The second try of this opening: used up, and still to be drawn. */
  private retried = false;
  private retrying = false;
  /** Whoever wants to hear that it stopped has heard. */
  private told = false;

  static getDerivedStateFromError(): Partial<State> {
    return { stopped: true };
  }

  private opened(): void {
    this.openedAt = performance.now();
    this.retried = false;
    this.retrying = false;
    this.told = false;
  }

  override componentDidMount(): void {
    this.opened();
  }

  override componentDidUpdate(before: Props, was: State): void {
    if (sameKeys(before.resetOn ?? NO_KEYS, this.props.resetOn ?? NO_KEYS)) return;
    this.opened();
    if (was.stopped && this.state.stopped) this.setState(WORKING);
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    // One failure can bring several errors: three charts that close, or what broke as it is taken away.
    if (!this.state.stopped || this.state.report !== null) return;
    if (this.retrying || (!this.retried && performance.now() - this.openedAt < OPENING_MS)) {
      this.retried = true;
      this.retrying = true;
      this.setState({ stopped: false });
      return;
    }
    this.setState({ report: reportOf(this.props.name, error, info.componentStack) });
    if (this.told) return;
    this.told = true;
    this.props.onStop?.();
  }

  private readonly openAgain = (): void => {
    this.opened();
    this.setState({ stopped: false, report: null, again: true });
  };

  override render(): ReactNode {
    const { name, children, view = 'panel', hint, className } = this.props;
    if (!this.state.stopped) {
      this.retrying = false;
      return typeof children === 'function' ? <Run work={children} /> : children;
    }
    if (view === 'none') return null;
    return <Stopped name={name} view={view} hint={hint} className={className} report={this.state.report} again={this.state.again} onOpen={this.openAgain} />;
  }
}

/** Runs children given as a function where the boundary around it catches what they throw. */
function Run({ work }: { work: () => ReactNode }): ReactNode {
  return work();
}

interface StoppedProps {
  name: string;
  view: 'panel' | 'bar' | 'icon';
  hint: string | undefined;
  className: string | undefined;
  report: Report | null;
  again: boolean;
  onOpen: () => void;
}

const reload = () => window.location.reload();

function Stopped({ name, view, hint, className, report, again, onOpen }: StoppedProps) {
  const title = `${name} stopped working`;
  if (view === 'icon') {
    return (
      <div role="alert" data-testid="stopped" data-part={name} className={cn('grid shrink-0 place-items-center', className)}>
        <button type="button" data-testid="stopped-open" title={`${title}. Open it again`} aria-label={`${title}. Open it again`} className="grid size-8 place-items-center rounded-lg text-warn hover:bg-panel-hover" onClick={onOpen}>
          <RotateCw className="size-4" strokeWidth={1.75} />
        </button>
      </div>
    );
  }
  if (view === 'bar') {
    return (
      <div role="alert" data-testid="stopped" data-part={name} className={cn('flex min-h-[42px] shrink-0 items-center gap-3 bg-panel px-4 text-[13.5px] text-ink-muted', className)}>
        <TriangleAlert className="size-4 shrink-0 text-warn" strokeWidth={1.75} />
        <span className="min-w-0 truncate" title={report?.message}>
          {hint === undefined ? title : `${title}. ${hint}`}
        </span>
        <button type="button" data-testid="stopped-open" className="h-7 shrink-0 rounded-md bg-panel-raised px-2.5 text-[13px] text-ink hover:bg-panel-hover phone:h-10" onClick={onOpen}>
          Open again
        </button>
      </div>
    );
  }
  return (
    <div role="alert" data-testid="stopped" data-part={name} className={cn('@container flex h-full min-h-0 w-full flex-1 flex-col overflow-auto bg-panel p-4 text-center', className)}>
      <StoppedCard title={title} report={report} actions={[{ label: 'Open again', testId: 'stopped-open', run: onOpen }, ...(again ? [{ label: 'Reload the page', testId: 'stopped-reload', run: reload }] : [])]}>
        {hint ?? 'The rest of the page still works.'}
      </StoppedCard>
    </div>
  );
}

interface Action {
  label: string;
  testId: string;
  run: () => void;
}

/** What a chart among sixteen leaves out, so that its button is on screen. */
const ROOMY = 'hidden @[240px]:block';

function StoppedCard({ title, report, actions, children }: { title: string; report: Report | null; actions: readonly Action[]; children: ReactNode }) {
  return (
    <div className="m-auto flex w-full max-w-sm flex-col items-center gap-3">
      <TriangleAlert className={cn('size-7 text-ink-faint', ROOMY)} strokeWidth={1.4} />
      <div className="flex flex-col gap-1">
        <p className="text-[14px] font-medium text-ink phone:text-[17px]">{title}</p>
        <p className={cn('text-[13px] leading-relaxed text-ink-muted phone:text-[15px]', ROOMY)}>{children}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {actions.map((action, i) => (
          <button key={action.label} type="button" data-testid={action.testId} className={cn(EMPTY_ACTION, i > 0 && 'bg-panel-raised text-ink hover:bg-panel-hover')} onClick={action.run}>
            {action.label}
          </button>
        ))}
      </div>
      {report !== null && <Details report={report} />}
    </div>
  );
}

/** The error itself, folded away: to be read, or copied for whoever repairs it. */
function Details({ report }: { report: Report }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(report.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <details data-testid="stopped-details" className="group w-full text-left">
      <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1 text-[13px] text-ink-faint select-none hover:text-ink-muted phone:py-2 phone:text-[15px] [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3 transition-transform group-open:rotate-90" />
        What went wrong
      </summary>
      <div className="mt-2 flex items-start gap-2 rounded-lg bg-panel-raised px-2.5 py-2">
        <code data-testid="stopped-message" className="min-w-0 flex-1 font-mono text-[13px] leading-relaxed break-words text-ink-muted">
          {report.message}
        </code>
        <button type="button" data-testid="stopped-copy" aria-label={copied ? 'Copied' : 'Copy the details'} title="Copy the details" className="grid size-6 shrink-0 place-items-center rounded text-ink-muted hover:bg-panel-hover hover:text-ink phone:size-10" onClick={copy}>
          {copied ? <Check className="size-3.5 text-up" /> : <Copy className="size-3.5" />}
        </button>
      </div>
    </details>
  );
}

/**
 * Around the whole app: what an error in the app itself leaves, instead of an empty page. The app's
 * state is gone then, so the only way on is to load the page again, which brings the charts back.
 */
export class AppBoundary extends Component<{ children: ReactNode }, { stopped: boolean; report: Report | null }> {
  override state: { stopped: boolean; report: Report | null } = { stopped: false, report: null };

  static getDerivedStateFromError(): { stopped: boolean } {
    return { stopped: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const report = reportOf('The page', error, info.componentStack);
    this.setState((now) => (now.report === null ? { report } : null));
  }

  override render(): ReactNode {
    if (!this.state.stopped) return this.props.children;
    return (
      <div role="alert" data-testid="app-stopped" className="@container flex h-full flex-col overflow-auto bg-canvas p-6 text-center text-ink">
        <StoppedCard title="WickXC stopped working" report={this.state.report} actions={[{ label: 'Reload', testId: 'app-reload', run: reload }]}>
          Reload to get your charts back. Orders and stops on the order server stay in place, but you have to sign in to it again, and nobody watches the price alerts of this page until then.
        </StoppedCard>
      </div>
    );
  }
}
