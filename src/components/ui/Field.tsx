import type React from 'react';
import { useId } from 'react';
import { cva } from 'class-variance-authority';
import { cn } from '../../utils/cn';

/* The focus ring comes from `styles/base.css`; never add `outline-none` to a field. */
const fieldVariants = cva(
  'w-full rounded-lg border border-line bg-field text-fg aria-invalid:border-accent-red aria-invalid:[--ring:var(--color-accent-red)]',
  {
    variants: {
      size: {
        sm: 'px-2.5 py-1.5 text-xs',
        md: 'px-3 py-2 text-ui',
      },
      mono: { true: 'font-mono', false: '' },
      withIcon: { true: 'pl-9', false: '' },
      withEndAction: { true: 'pr-8', false: '' },
    },
    defaultVariants: { size: 'md', mono: false, withIcon: false, withEndAction: false },
  },
);

interface FieldOptions {
  size?: 'sm' | 'md';
  /** Monospace text (paths, URLs, numbers). */
  mono?: boolean;
  /**
   * Why the value was refused, shown under the field. Set it when a submit fails; for a hint while
   * the value is still being typed, `aria-invalid` alone marks the field.
   */
  error?: string | null;
}

/** Attributes of a field with an `error`, and the line that says it. */
function useFieldError(error: string | null | undefined) {
  const id = useId();
  if (!error) return { invalid: {}, message: null };
  return {
    invalid: { 'aria-invalid': true, 'aria-describedby': id },
    message: (
      <p id={id} role="alert" className="mt-1 text-xs text-accent-red">
        {error}
      </p>
    ),
  };
}

export interface TextFieldProps extends Omit<React.ComponentProps<'input'>, 'size'>, FieldOptions {
  /** Icon shown inside the field on the left (search, link). */
  icon?: React.ReactNode;
  /** A small control inside the field on the right, usually an `IconButton size="xs"` that clears it. */
  endAction?: React.ReactNode;
}

/** Single-line text input. `type="text"` by default. */
export function TextField({ size, mono, icon, endAction, type = 'text', error, className, ...props }: TextFieldProps) {
  const { invalid, message } = useFieldError(error);
  const decorated = Boolean(icon) || Boolean(endAction);
  const input = (
    <input
      type={type}
      className={cn(
        fieldVariants({ size, mono, withIcon: Boolean(icon), withEndAction: Boolean(endAction) }),
        !decorated && className,
        error && 'motion-safe:animate-shake',
      )}
      {...props}
      {...invalid}
    />
  );
  return (
    <>
      {decorated ? (
        <div className={cn('relative w-full', className)}>
          {icon && (
            <span className="pointer-events-none absolute top-1/2 left-3 flex -translate-y-1/2 text-fg-muted">{icon}</span>
          )}
          {input}
          {endAction && <span className="absolute top-1/2 right-1 flex -translate-y-1/2">{endAction}</span>}
        </div>
      ) : (
        input
      )}
      {message}
    </>
  );
}

interface TextAreaProps extends React.ComponentProps<'textarea'>, FieldOptions {}

/** Multi-line text input. */
export function TextArea({ size, mono, error, className, ...props }: TextAreaProps) {
  const { invalid, message } = useFieldError(error);
  return (
    <>
      <textarea
        className={cn(fieldVariants({ size, mono }), 'resize-y', error && 'motion-safe:animate-shake', className)}
        {...props}
        {...invalid}
      />
      {message}
    </>
  );
}

interface FieldLabelProps extends React.ComponentProps<'label'> {}

/** Small uppercase label above a field. Pass `htmlFor` with the field's id. */
export function FieldLabel({ className, ...props }: FieldLabelProps) {
  return <label className={cn('label-caps mb-1.5 block', className)} {...props} />;
}
