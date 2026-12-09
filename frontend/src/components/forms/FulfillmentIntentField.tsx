import { useId } from "react";
import { Radio } from "../ui/Radio";
import FieldError from "./FieldError";
import { fieldLabelClass } from "../../theme/controls";
import { cn } from "../../theme/cn";
import {
  FULFILLMENT_INTENT_HINT,
  FULFILLMENT_INTENT_LABEL,
  FULFILLMENT_INTENTS,
} from "../../utils/dropStage";

/**
 * Required "how will it reach orgs?" choice. The whole tile is the radio
 * target; checked tiles reuse the same yellow wash as other radio cards.
 */
export function FulfillmentIntentField({
  name = "fulfillmentIntent",
  error,
  disabled = false,
}: {
  name?: string;
  error?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const legendId = `${id}-legend`;

  return (
    <fieldset className="min-w-0 border-0 p-0" disabled={disabled}>
      <legend id={legendId} className={fieldLabelClass}>
        How will it reach orgs?
      </legend>
      <div
        role="radiogroup"
        aria-labelledby={legendId}
        aria-required="true"
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error ? true : undefined}
        className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2"
      >
        {FULFILLMENT_INTENTS.map((intent) => (
          <label
            key={intent}
            className={cn(
              "flex min-w-0 cursor-pointer items-start gap-3 rounded-buzzField border border-line bg-surface-tile p-3 text-left transition hover:border-quiet",
              "has-[:checked]:border-buzz-yellowLine has-[:checked]:bg-accent-wash",
              // The escape hatch closes the grid instead of leaving a hole.
              intent === "unsure" && "sm:col-span-2",
              disabled && "cursor-not-allowed opacity-60 hover:border-line",
            )}
          >
            <Radio
              className="mt-0.5"
              name={name}
              value={intent}
              required
              disabled={disabled}
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-primary">
                {FULFILLMENT_INTENT_LABEL[intent]}
              </span>
              <span className="mt-1 block text-xs text-buzz-inkFaint">
                {FULFILLMENT_INTENT_HINT[intent]}
              </span>
            </span>
          </label>
        ))}
      </div>
      {error ? <FieldError id={errorId} message={error} /> : null}
    </fieldset>
  );
}
