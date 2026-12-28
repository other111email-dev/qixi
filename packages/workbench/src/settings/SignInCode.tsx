/**
 * A one-time sign-in link as a QR code, beside Copy (batch 50 item 10): for signing a phone or a tablet in. It goes
 * when the link does: used, ended or replaced by a newer one (its invite is off the list), or out of time.
 */
import { useEffect, useMemo, useRef } from "react";
import type { AccessInvite, AccessLink } from "@zhinu/core";
import { onlyHere, signInSvg } from "./sign-in-code.ts";

/** `invites`: the links not used yet, as last read; `url`: the address the link is given with. */
export function SignInCode({ link, url, invites }: { link: AccessLink; url: string; invites: readonly AccessInvite[] }) {
  const svg = useMemo(() => signInSvg(url), [url]);
  // A list read before the link was made doesn't have it yet; one that had it and doesn't any more says it is gone.
  const seen = useRef(false), listed = invites.some((i) => i.id === link.id);
  useEffect(() => {
    if (listed) seen.current = true;
  }, [listed]);
  if ((seen.current && !listed) || Date.parse(link.expires) <= Date.now()) return <p className="muted" role="status">This link was used or has ended.</p>;
  if (onlyHere(url)) return <p className="muted">This link opens only on this computer, so there is no code to scan.</p>;
  if (!svg) return null;
  return (
    <div className="phone-qr">
      <div className="phone-qr-code sign-in-code" role="img" aria-label={`QR code of the sign-in link for ${link.person}`} dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="muted">Scan it with the device that should be signed in. It works once, and only for {link.person}.</p>
    </div>
  );
}
