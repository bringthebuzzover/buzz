import {
  carrierLabel,
  knownDestination,
  mergeShipment,
  omitShipment,
  shipmentDestination,
} from "./shipments";

describe("shipments", () => {
  it("labels carriers", () => {
    expect(carrierLabel("ups")).toBe("UPS");
    expect(carrierLabel("fedex")).toBe("FedEx");
    expect(carrierLabel("unknown")).toBe("Unknown");
  });

  it("omits an unknown destination and keeps a known one", () => {
    const bare = { id: "1", trackingNumber: "1Z", carrier: "ups", trackUrl: null };
    const addressed = {
      ...bare,
      shippingAddressSnapshot: { formatted: "2301 Bancroft Way, Berkeley, CA 94720" },
    };
    expect(knownDestination(bare)).toBeNull();
    expect(shipmentDestination(bare)).toBe("Destination unknown");
    expect(knownDestination(addressed)).toBe("2301 Bancroft Way, Berkeley, CA 94720");
  });

  it("merges by id and omits by id", () => {
    const ups = {
      id: "1",
      trackingNumber: "1ZAA",
      carrier: "ups",
      trackUrl: null,
    };
    const fedex = {
      id: "2",
      trackingNumber: "123",
      carrier: "fedex",
      trackUrl: null,
    };
    expect(mergeShipment([ups], ups)).toEqual([ups]);
    expect(mergeShipment([ups], fedex)).toEqual([ups, fedex]);
    expect(omitShipment([ups, fedex], "1")).toEqual([fedex]);
  });
});
