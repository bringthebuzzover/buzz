/**
 * Org campaign card: one tracking line. The full carrier, number, and
 * destination (only when we know it) live in a read-only modal. The brand
 * shipment editor is a different modal.
 */
import { useState } from "react";
import { Modal } from "../ui/Modal";
import { TEXT } from "../../theme/tokens";
import { focusRingClass } from "../../theme/controls";
import { MOTION } from "../../theme/motion";
import { cn } from "../../theme/cn";
import { carrierLabel, knownDestination, type Shipment } from "../../utils/shipments";
import { safeHttpUrl } from "../../utils/safeHttpUrl";

export function OrgTracking({ shipments }: { shipments: Shipment[] }) {
  const [open, setOpen] = useState(false);
  const summary =
    shipments.length === 1
      ? `#${shipments[0].trackingNumber}`
      : `${shipments.length} shipments`;

  return (
    <>
      <p className={cn(TEXT.body, "text-primary")}>
        {summary}.{" "}
        <button
          type="button"
          aria-haspopup="dialog"
          data-testid="org-tracking-open"
          className={cn(
            "text-accent hover:underline hover:text-buzz-yellowHover",
            MOTION.press,
            focusRingClass,
          )}
          onClick={() => setOpen(true)}
        >
          See tracking details.
        </button>
      </p>
      {open ? (
        <Modal title="Tracking" onClose={() => setOpen(false)}>
          <ul className="flex flex-col gap-5" data-testid="org-tracking-modal">
            {shipments.map((shipment) => {
              const destination = knownDestination(shipment);
              const trackHref = safeHttpUrl(shipment.trackUrl);
              return (
                <li key={shipment.id} className={cn(TEXT.body, "flex flex-col gap-1 text-primary")}>
                  <span className="text-xs text-quiet">{carrierLabel(shipment.carrier)}</span>
                  {trackHref ? (
                    <a
                      href={trackHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`track-link-${shipment.id}`}
                      className={cn(
                        "break-all underline decoration-buzz-paper30 underline-offset-4 transition hover:decoration-primary",
                        focusRingClass,
                      )}
                    >
                      #{shipment.trackingNumber}
                    </a>
                  ) : (
                    <span className="break-all">#{shipment.trackingNumber}</span>
                  )}
                  {destination ? (
                    <span className="max-w-sm text-xs text-quiet">Destination: {destination}</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Modal>
      ) : null}
    </>
  );
}
