'use client';

import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { type ButtonHTMLAttributes, type Ref } from 'react';
import { cn } from './cn.js';
import { useJelly } from './designpass/jelly-button.js';

/**
 * Exported separately from the component so a Radix `asChild` target (a link, a
 * DropdownMenu.Trigger) can wear button styling without nesting a <button>.
 *
 * No focus-ring utilities here: `theme.css` puts a two-tone ring on
 * `:where(:focus-visible)` globally, so every focusable element gets one and none of
 * them can forget it.
 */
export const buttonVariants = cva(
  // Float and Pulse: pills. Blueprint: square (its radius tokens are 0), mono capitals.
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,transform] active:translate-y-px theme-pulse:transition-[color,background-color,border-color,box-shadow] theme-pulse:active:translate-y-0 disabled:pointer-events-none disabled:opacity-50 theme-float:rounded-full theme-pulse:rounded-full theme-pulse:font-semibold theme-blueprint:font-mono theme-blueprint:text-[0.75rem] theme-blueprint:tracking-[0.06em] theme-blueprint:uppercase',
  {
    variants: {
      variant: {
        // Pulse lifts the primary on a soft accent-coloured shadow.
        primary:
          'bg-accent text-on-accent hover:bg-accent-hover theme-pulse:shadow-[0_6px_20px_-8px_var(--color-accent)] theme-pulse:hover:shadow-[0_10px_28px_-8px_var(--color-accent)]',
        // Blueprint draws the quieter buttons as outlines.
        secondary:
          'bg-surface-sunken text-text hover:bg-surface-hover theme-blueprint:border theme-blueprint:border-border-strong theme-blueprint:bg-transparent',
        outline:
          'border border-border bg-surface text-text hover:bg-surface-hover theme-pulse:border-border-strong theme-pulse:bg-transparent',
        ghost: 'text-text-muted hover:bg-surface-hover hover:text-text',
        danger: 'bg-danger text-on-accent hover:brightness-110',
      },
      size: {
        sm: 'h-7 px-2 text-xs',
        md: 'h-9 px-3 text-sm',
        lg: 'h-11 px-5 text-base',
        icon: 'size-9',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /** Render the child element instead of a <button>, keeping the styling. */
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Component = asChild ? Slot : 'button';
  // Pulse: designpass's JellyButton spring (a no-op in every other theme).
  const jelly = useJelly(props);
  return (
    <Component className={cn(buttonVariants({ variant, size }), className)} {...props} {...jelly} />
  );
}
