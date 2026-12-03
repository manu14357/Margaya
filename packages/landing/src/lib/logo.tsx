import { useLandingAsset } from "../links";
import { cn } from "./cn";

/**
 * The Margaya wordmark. Both apps serve `/logo-dark.svg` (for light
 * backgrounds) and `/logo-light.svg` (for dark ones) from `public/`.
 */
export function LandingLogo({ className }: { className?: string }) {
  const dark = useLandingAsset("/logo-dark.svg");
  const light = useLandingAsset("/logo-light.svg");
  return (
    <span className={cn("inline-flex items-center", className)}>
      <img
        src={dark}
        alt="Margaya"
        width={24}
        height={24}
        className="h-6 w-auto dark:hidden"
      />
      <img
        src={light}
        alt="Margaya"
        width={24}
        height={24}
        className="hidden h-6 w-auto dark:block"
      />
    </span>
  );
}
