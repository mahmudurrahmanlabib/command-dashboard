/**
 * The icon a resource is shown with, always as a rounded square. In order:
 * its own icon, its product's icon, the provider's logo, then (for cloud
 * accounts and servers) the hosting provider's logo, then the type icon.
 * Only our own /api/media paths are rendered as images.
 */
import { isMediaPath } from "@command/core/media-path";
import { ProviderLogo, providerIconSrc } from "@/components/cmd/provider-logo";
import { ResourceIcon } from "@/components/resource-bits";

export type LogoResource = { type: string; icon?: string | null; productIcon?: string | null; provider?: string | null; hostingProvider?: string | null };

/** Corner radius shared by every resource icon, so they line up across pages. */
export const resourceRadius = (size: number) => Math.round(size * 0.3);

export function ResourceLogo({ resource, size = 36 }: { resource: LogoResource; size?: number }) {
  const r = resourceRadius(size);
  const src = isMediaPath(resource.icon) ? resource.icon : isMediaPath(resource.productIcon) ? resource.productIcon : null;
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" width={size} height={size} className="shrink-0 object-contain" style={{ width: size, height: size, borderRadius: r, background: "var(--card2)" }} />
    );
  }
  if (resource.provider && providerIconSrc(resource.provider)) return <ProviderLogo name={resource.provider} size={size} shape="rounded" />;
  // A cloud account or server without its own icon wears its provider's logo ("Cloudflare Registrar" → Cloudflare).
  if ((resource.type === "account" || resource.type === "server") && resource.hostingProvider && providerIconSrc(resource.hostingProvider)) {
    return <ProviderLogo name={resource.hostingProvider} size={size} shape="rounded" />;
  }
  return (
    <span className="ri" style={{ width: size, height: size, borderRadius: r }} aria-hidden="true">
      <ResourceIcon type={resource.type} className="size-[50%]" />
    </span>
  );
}
