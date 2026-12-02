export type Shipment = {
  id: string;
  trackingNumber: string;
  carrier: string;
  trackUrl: string | null;
  shippingAddressSnapshot?: {
    shippingLine1?: string | null;
    shippingLine2?: string | null;
    shippingCity?: string | null;
    shippingState?: string | null;
    shippingPostalCode?: string | null;
    formatted?: string | null;
  } | null;
  shippingAddressCapturedAt?: number | null;
};

function destinationLine(shipment: Shipment): string {
  const snapshot = shipment.shippingAddressSnapshot;
  if (!snapshot) return "";
  if (snapshot.formatted?.trim()) return snapshot.formatted.trim();
  return [
    [snapshot.shippingLine1, snapshot.shippingLine2].filter(Boolean).join(", "),
    [snapshot.shippingCity, snapshot.shippingState].filter(Boolean).join(", "),
    snapshot.shippingPostalCode,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Brand and admin lists still say "Destination unknown" when the snapshot is empty. */
export function shipmentDestination(shipment: Shipment): string {
  return destinationLine(shipment) || "Destination unknown";
}

/** Null when the seat has no captured address, so a read-only view can omit the line. */
export function knownDestination(shipment: Shipment): string | null {
  return destinationLine(shipment) || null;
}

export function carrierLabel(carrier: string): string {
  if (carrier === "ups") return "UPS";
  if (carrier === "fedex") return "FedEx";
  return "Unknown";
}

export function mergeShipment(list: Shipment[], next: Shipment): Shipment[] {
  return list.some((row) => row.id === next.id) ? list : [...list, next];
}

export function omitShipment(list: Shipment[], shipmentId: string): Shipment[] {
  return list.filter((row) => row.id !== shipmentId);
}
