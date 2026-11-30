import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out-quint)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground shadow-card [@media(hover:hover)]:hover:brightness-110",
        secondary: "bg-secondary text-secondary-foreground [@media(hover:hover)]:hover:bg-accent [@media(hover:hover)]:hover:brightness-110",
        outline: "border border-input bg-transparent [@media(hover:hover)]:hover:bg-accent",
        ghost: "[@media(hover:hover)]:hover:bg-accent",
        danger: "bg-danger text-white [@media(hover:hover)]:hover:brightness-110",
        discord: "bg-[#5865f2] text-white shadow-card [@media(hover:hover)]:hover:bg-[#4752c4]",
        link: "h-auto px-0 text-primary-text underline-offset-4 active:scale-100 [@media(hover:hover)]:hover:underline",
      },
      size: {
        sm: "h-8 px-3 text-[13px]",
        md: "h-10 px-4",
        lg: "h-12 px-6 text-base",
        icon: "size-10",
        "icon-sm": "size-8",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export interface ButtonProps extends React.ComponentProps<"button">, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
