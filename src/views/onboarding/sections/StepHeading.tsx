import { useEffect, useRef } from 'react';

export interface StepHeadingProps {
  id: string;
  title: string;
  description: string;
  /** "Step 2 of 4", read after the title. */
  position: string;
}

/** Title of a step. It takes the focus when the step opens, so keyboard and screen reader start at its top. */
export function StepHeading({ id, title, description, position }: StepHeadingProps) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);

  return (
    <header className="flex flex-col gap-1.5">
      <p id={`${id}-position`} className="text-xs font-semibold text-fg-secondary">
        {position}
      </p>
      <h1
        ref={ref}
        id={id}
        tabIndex={-1}
        aria-describedby={`${id}-position`}
        className="text-3xl leading-tight font-extrabold tracking-tight text-balance text-fg outline-none"
      >
        {title}
      </h1>
      <p className="max-w-prose text-md leading-normal text-fg-secondary">{description}</p>
    </header>
  );
}
