import { cn } from '../ui/cn.ts';
import { Dialog, DialogContent } from '../ui/primitives.tsx';
import type { OrderAnswer, OrderQuestion } from './useOrders.ts';

const PLAIN = 'h-8 rounded-md bg-panel-raised px-3 text-sm text-ink hover:bg-panel-hover phone:flex-1';

/** Asks before a change reaches a real account, before a position is closed and before trading stops. */
export function OrderQuestionDialog({ question, onAnswer }: { question: OrderQuestion | null; onAnswer: (answer: OrderAnswer) => void }) {
  return (
    <Dialog open={question !== null} onOpenChange={(open) => !open && onAnswer('no')}>
      {question !== null && (
        <DialogContent data-testid="order-question" title={question.title} className={cn('w-[min(420px,calc(100vw-2rem))]', question.second !== undefined && 'w-[min(500px,calc(100vw-2rem))]')}>
          <p className="px-4 pb-4 text-sm text-ink-muted phone:px-5">{question.text}</p>
          <div className={cn('flex justify-end gap-2 px-4 pb-4 phone:px-5', question.second !== undefined && 'phone:flex-col-reverse')}>
            <button type="button" data-testid="order-question-no" className={PLAIN} onClick={() => onAnswer('no')}>
              {question.no ?? (question.ends ? 'Keep it' : 'Leave it')}
            </button>
            {question.second !== undefined && (
              <button type="button" data-testid="order-question-second" className={PLAIN} onClick={() => onAnswer('second')}>
                {question.second}
              </button>
            )}
            <button
              type="button"
              data-testid="order-question-yes"
              className={cn('h-8 rounded-md px-3 text-sm font-medium text-canvas hover:brightness-110 phone:flex-1', question.ends ? 'bg-down' : 'bg-ink')}
              onClick={() => onAnswer('yes')}
            >
              {question.action}
            </button>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
