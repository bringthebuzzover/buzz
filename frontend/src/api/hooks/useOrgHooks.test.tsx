import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { flushPromises, renderWithProviders } from "../../testUtils";
import { useUpdateOrgProfile, type OrgProfile } from "./useOrgHooks";

jest.mock("../../contexts/AuthContext", () => {
  const actual = jest.requireActual("../../contexts/AuthContext");
  return {
    ...actual,
    useAuth: () => ({ status: "authenticated", user: null }),
  };
});

describe("useUpdateOrgProfile", () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([null, undefined, "unexpected_status"])(
    "normalizes tiktokConnectionStatus (%p) in cache and onSaved",
    async (rawStatus) => {
      const savedProfiles: OrgProfile[] = [];
      let triggerSave: (() => Promise<OrgProfile>) | undefined;

      function Harness() {
        const update = useUpdateOrgProfile((profile) => {
          savedProfiles.push(profile);
        });
        triggerSave = () => update.mutateAsync({ orgName: "Updated Org" });
        return null;
      }

      jest.spyOn(require("../client"), "apiFetch").mockResolvedValue({
        data: {
          id: "org-1",
          orgName: "Updated Org",
          university: "Cornell",
          eduEmail: "club@cornell.edu",
          tiktokConnectionStatus: rawStatus,
        },
        meta: null,
        error: null,
      });

      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const { unmount } = renderWithProviders(
        <QueryClientProvider client={queryClient}>
          <Harness />
        </QueryClientProvider>,
      );

      let result: OrgProfile | undefined;
      await act(async () => {
        result = await triggerSave?.();
        await flushPromises();
      });

      expect(result?.tiktokConnectionStatus).toBe("disabled");
      expect(savedProfiles).toHaveLength(1);
      expect(savedProfiles[0].tiktokConnectionStatus).toBe("disabled");
      expect(
        queryClient.getQueryData<OrgProfile>(["org-profile"])
          ?.tiktokConnectionStatus,
      ).toBe("disabled");

      unmount();
      queryClient.clear();
    },
  );
});
