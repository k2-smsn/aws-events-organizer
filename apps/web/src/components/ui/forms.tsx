import { Eye, EyeOff } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";

export const inputClass =
  "w-full min-h-11 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink shadow-[inset_0_1px_2px_rgb(0_0_0/0.05)] transition-[border-color,box-shadow] duration-150 placeholder:text-ink-muted hover:border-ink-muted/40 focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15";

// A form field: a label above its input, and an optional hint under it.
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block space-y-1">
    <span className="block text-sm font-medium text-ink">{label}</span>
    {children}
    {hint && <span className="block text-xs text-ink-muted">{hint}</span>}
  </label>
);

// A password field with a button that shows the password as plain text, to check it for a typo, and a warning while
// Caps Lock is on. The password is hidden again whenever its form is sent, so it is never left showing on a shared
// computer. The label is tied to the input by id, not by wrapping, so the button keeps a name of its own.
export const PasswordField = ({
  label,
  value,
  onChange,
  autoComplete = "current-password",
  inputRef,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  inputRef?: Ref<HTMLInputElement>;
}) => {
  const id = useId();
  const ownRef = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  useEffect(() => {
    const form = ownRef.current?.form;
    if (!form) return;
    const hide = () => setShown(false);
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, []);

  const setRefs = (el: HTMLInputElement | null) => {
    ownRef.current = el;
    if (typeof inputRef === "function") inputRef(el);
    else if (inputRef) inputRef.current = el;
  };
  const readCapsLock = (e: KeyboardEvent<HTMLInputElement>) => setCapsLock(e.getModifierState("CapsLock"));

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        <input
          ref={setRefs}
          id={id}
          className={`${inputClass} pr-12`}
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={readCapsLock}
          onKeyUp={readCapsLock}
          onBlur={() => setCapsLock(false)}
          aria-describedby={capsLock ? `${id}-caps` : undefined}
        />
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? "Hide password" : "Show password"}
          title={shown ? "Hide password" : "Show password"}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-ink-muted transition-colors hover:text-ink"
        >
          {shown ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
        </button>
      </div>
      {capsLock && (
        <p id={`${id}-caps`} className="text-xs font-medium text-warning">
          Caps Lock is on.
        </p>
      )}
    </div>
  );
};
