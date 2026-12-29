import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold transition-all duration-150 select-none disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.97] active:opacity-90",
  {
    variants: {
      variant: {
        default:
          "bg-gradient-to-b from-[#F97316] to-[#EA580C] text-white hover:brightness-110 shadow-[0_6px_20px_-6px_rgba(234,88,12,0.55)] ring-1 ring-white/10",
        secondary:
          "bg-card-elevated text-foreground hover:bg-muted border border-border-strong",
        outline:
          "border border-border-strong bg-transparent text-foreground hover:bg-card",
        ghost:
          "text-muted-foreground hover:text-foreground hover:bg-white/[0.06]",
        accent:
          "bg-gradient-to-b from-[#34D399] to-[#10B981] text-accent-foreground hover:brightness-105 font-bold shadow-[0_6px_18px_-6px_rgba(16,185,129,0.45)]",
        destructive:
          "bg-destructive text-white hover:brightness-110 shadow-[0_6px_18px_-6px_rgba(220,38,38,0.45)]",
      },
      size: {
        default: "min-h-[44px] px-4 py-2 sm:min-h-[40px]",
        sm: "min-h-[38px] rounded-lg px-3.5 text-xs sm:min-h-[34px]",
        lg: "h-12 rounded-xl px-6 text-base",
        xl: "h-14 rounded-2xl px-8 text-lg",
        icon: "h-11 w-11 sm:h-10 sm:w-10",
        "icon-lg": "h-14 w-14 rounded-full",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
