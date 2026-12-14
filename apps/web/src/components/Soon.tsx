import { soonWord } from "../lib/when";

// "Today · ", "Tomorrow · " or "Happening now · " in front of an event's date, or nothing (see soonWord).
export const Soon = ({ startsAt, endsAt }: { startsAt: string; endsAt: string | null }) => {
  const word = soonWord(startsAt, endsAt, Date.now());
  return word ? <span className="font-semibold text-brand">{word} &middot; </span> : null;
};
