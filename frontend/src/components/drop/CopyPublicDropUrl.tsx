/**
 * Copyable `{origin}/d/{id}` for admin ops paste and brand portal (PRODUCT §6.3.4).
 * Brands get the path as text only — no intent list. Pen: the URL in a
 * field-style box with a ghost copy button beside it.
 */
import CopyField from "./CopyField";
import { publicDropAbsUrl } from "../../utils/oauthNext";

export default function CopyPublicDropUrl({
  dropId,
  testId = "copy-public-drop-url",
}: {
  dropId: string;
  testId?: string;
}) {
  return <CopyField value={publicDropAbsUrl(dropId)} label="public URL" testId={testId} />;
}
