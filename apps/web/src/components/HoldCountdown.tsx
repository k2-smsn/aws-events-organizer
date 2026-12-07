import { useEffect, useRef } from "react";
import { formatCountdown, msLeft } from "../lib/tickets";
import { useNow } from "../hooks/useNow";

// "Hold expires in m:ss", counting down from the SERVER's expiry time. When it reaches 0 the parent is told once
// (onExpired) so it can reload: the server decides whether the hold is really over, this is only the display.
export const HoldCountdown = ({ expiresAt, onExpired }: { expiresAt: string; onExpired: () => void }) => {
  const now = useNow();
  const left = msLeft(expiresAt, now);
  const fired = useRef(false);

  useEffect(() => {
    if (left === 0 && !fired.current) {
      fired.current = true;
      onExpired();
    }
  }, [left, onExpired]);

  if (left === 0) return <span className="font-medium text-danger">Hold expired</span>;
  return (
    <span>
      Hold expires in <strong className="tabular-nums">{formatCountdown(left)}</strong>
    </span>
  );
};
