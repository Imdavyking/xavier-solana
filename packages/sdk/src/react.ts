import { createElement, useEffect, useRef, type CSSProperties } from "react";
import {
  mountPayButton,
  type PayButtonHandle,
  type PayButtonOptions,
} from "./button.js";

export type { PayButtonOptions } from "./button.js";

export interface XavierPayButtonProps extends PayButtonOptions {
  className?: string;
  style?: CSSProperties;
}

/**
 * <XavierPayButton xavier={xavier} payment={{ currency: "usdc", amount: "25" }} />
 * Renders "Pay ₦35,000" using the quoted fiat price. Create the `xavier` instance once (module scope or useMemo).
 */
export function XavierPayButton(props: XavierPayButtonProps) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useRef<PayButtonHandle | null>(null);
  const latest = useRef(props);
  latest.current = props;

  // Mount once per Xavier instance; callbacks are read through `latest` so they never go stale.
  useEffect(() => {
    const h = mountPayButton(ref.current!, {
      ...latest.current,
      onSuccess: (r) => latest.current.onSuccess?.(r),
      onError: (e) => latest.current.onError?.(e),
    });
    handle.current = h;
    return () => {
      h.destroy();
      handle.current = null;
    };
  }, [props.xavier]);

  // Cheap: only re-quotes when `payment` actually changed (compared by value).
  useEffect(() => {
    handle.current?.update({
      payment: props.payment,
      label: props.label,
      theme: props.theme,
      disabled: props.disabled,
      refreshMs: props.refreshMs,
    });
  });

  return createElement("div", {
    ref,
    className: props.className,
    style: { display: "inline-block", ...props.style },
  });
}
