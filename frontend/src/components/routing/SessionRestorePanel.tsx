/**
 * Soft session-restore failure: refresh worked (or token still present) but
 * `/me` could not be reached. Offer Retry before forcing login.
 */
import { useAuth } from "../../contexts/AuthContext";
import AuthShell from "../site/AuthShell";
import { Button } from "../forms/controls";
import { TEXT } from "../../theme/tokens";
import { cn } from "../../theme/cn";

export default function SessionRestorePanel({
  className = "",
  embedded = false,
}: {
  className?: string;
  embedded?: boolean;
}) {
  const { retryRestore, abandonRestore } = useAuth();

  const body = (
    <div data-testid="session-restore-panel">
      <h1 className={cn(TEXT.h1, "mb-2 text-balance text-primary")}>
        Couldn&apos;t restore your session
      </h1>
      <p className="mb-8 text-sm text-muted">
        We couldn&apos;t reach the server. Your session may still be valid.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button
          type="button"
          data-testid="session-restore-retry"
          onClick={() => {
            void retryRestore();
          }}
        >
          Retry
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="session-restore-signin"
          onClick={() => abandonRestore()}
        >
          Sign in
        </Button>
      </div>
    </div>
  );

  if (embedded) {
    return <div className={cn("mb-6 text-center", className)}>{body}</div>;
  }

  return (
    <AuthShell
      align="center"
      className={cn("max-w-2xl items-center text-center", className)}
    >
      {body}
    </AuthShell>
  );
}
