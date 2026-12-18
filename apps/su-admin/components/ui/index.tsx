// Small shadcn/ui-style primitives (same class names and variants), written out here so the app has no UI registry step.
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, LabelHTMLAttributes, ReactNode,
  SelectHTMLAttributes, TdHTMLAttributes, TextareaHTMLAttributes, ThHTMLAttributes } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'default' | 'outline' | 'destructive' | 'ghost';
const variants: Record<Variant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90',
  outline: 'border border-border bg-white hover:bg-muted',
  destructive: 'bg-destructive text-white hover:bg-destructive/90',
  ghost: 'hover:bg-muted',
};
export function Button({ variant = 'default', size = 'md', className, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }) {
  return <button {...p} className={cx('inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors',
    'disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
    size === 'sm' ? 'h-8 px-3 text-xs' : 'h-9 px-4 text-sm', variants[variant], className)} />;
}

const field = 'h-9 w-full rounded-md border border-border bg-white px-3 text-sm shadow-xs placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(field, className)} />;
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(field, className)} />;
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) =>
  <textarea {...p} className={cx(field, 'h-auto min-h-20 py-2', className)} />;
export const Label = ({ className, ...p }: LabelHTMLAttributes<HTMLLabelElement>) =>
  <label {...p} className={cx('mb-1 block text-sm font-medium', className)} />;

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="space-y-1"><Label>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}

export const Card = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) =>
  <div {...p} className={cx('rounded-lg border border-border bg-white shadow-sm', className)} />;
export const CardHeader = ({ title, description, action }: { title: ReactNode; description?: ReactNode; action?: ReactNode }) => (
  <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
    <div><h2 className="font-semibold">{title}</h2>{description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}</div>
    {action}
  </div>
);
export const CardBody = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div {...p} className={cx('p-5', className)} />;

export const Table = ({ children }: { children: ReactNode }) =>
  <div className="overflow-x-auto"><table className="w-full text-sm">{children}</table></div>;
export const Th = ({ className, ...p }: ThHTMLAttributes<HTMLTableCellElement>) =>
  <th {...p} className={cx('border-b border-border px-3 py-2 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground', className)} />;
export const Td = ({ className, ...p }: TdHTMLAttributes<HTMLTableCellElement>) =>
  <td {...p} className={cx('border-b border-border px-3 py-2 align-middle', className)} />;

const tones = {
  green: 'bg-green-50 text-green-700 ring-green-600/20', amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20', gray: 'bg-slate-50 text-slate-600 ring-slate-500/20',
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/20',
};
export function Badge({ tone = 'gray', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={cx('inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone])}>{children}</span>;
}

const STATUS_TONE: Record<string, keyof typeof tones> = {
  active: 'green', applied: 'green', pending: 'amber', sent: 'blue', suspended: 'red', failed: 'red', retired: 'gray',
  credit: 'green', debit: 'amber',
};
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={STATUS_TONE[status] ?? 'gray'}>{status}</Badge>;

export function Alert({ tone = 'red', children }: { tone?: 'red' | 'amber' | 'green' | 'blue'; children: ReactNode }) {
  const c = { red: 'border-red-200 bg-red-50 text-red-800', amber: 'border-amber-200 bg-amber-50 text-amber-900',
    green: 'border-green-200 bg-green-50 text-green-800', blue: 'border-blue-200 bg-blue-50 text-blue-900' }[tone];
  return <div role="alert" className={cx('rounded-md border px-3 py-2 text-sm', c)}>{children}</div>;
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'red' | 'amber' }) {
  return <Card className="p-4"><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
    <p className={cx('num mt-1 text-2xl font-semibold', tone === 'red' && 'text-destructive', tone === 'amber' && 'text-warning')}>{value}</p></Card>;
}

export function PageTitle({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div><h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}</div>{action}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-3 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}
