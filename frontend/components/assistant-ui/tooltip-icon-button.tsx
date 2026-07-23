"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

type TooltipIconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tooltip?: string;
  side?: "top" | "right" | "bottom" | "left";
  variant?: string;
  size?: string;
  children?: ReactNode;
};

// Compact icon button (copy / regenerate / more / code-copy). Unsized lucide icons
// default to 24px, which read oversized in the action bar — cap them at 16px unless
// the caller sets an explicit size- class.
export function TooltipIconButton({ tooltip, className, children, ...props }: TooltipIconButtonProps) {
  return (
    <button
      type="button"
      aria-label={tooltip}
      title={tooltip}
      className={cn(
        "inline-flex size-7 items-center justify-center rounded-md transition-colors hover:bg-muted disabled:opacity-50 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
