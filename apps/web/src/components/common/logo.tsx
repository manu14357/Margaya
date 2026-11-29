import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/cn";
import useProjectStore from "@/store/project";

type LogoProps = {
  className?: string;
};

export function Logo({ className = "" }: LogoProps) {
  const setProject = useProjectStore((state) => state.setProject);

  return (
    <Link
      onClick={() => {
        setProject(undefined);
      }}
      to="/dashboard"
      // The way home on the auth and setup screens: a 44px hit area on touch
      // (the mark itself stays 24px) and a visible focus ring.
      className={cn(
        "relative w-auto rounded-sm outline-hidden focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-2.5 pointer-coarse:after:content-['']",
        className,
      )}
    >
      <img
        src="/logo-dark.svg"
        alt="Margaya"
        className="h-6 w-auto dark:hidden"
      />
      <img
        src="/logo-light.svg"
        alt="Margaya"
        className="hidden h-6 w-auto dark:block"
      />
    </Link>
  );
}
