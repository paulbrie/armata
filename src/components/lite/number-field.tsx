"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

const inputClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm tabular-nums";

/** A number typed in, taken on Enter or when it loses focus (so "0." on the way to "0.05" isn't refused). */
export function NumberField({
  id,
  value,
  step,
  min,
  max,
  className,
  onCommit,
}: {
  id: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  className?: string;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setText(String(value));
  }
  const commit = () => {
    const parsed = Number(text);
    if (text.trim() !== "" && Number.isFinite(parsed) && parsed !== value) onCommit(parsed);
    else setText(String(value));
  };
  return (
    <input
      id={id}
      type="number"
      inputMode="decimal"
      className={cn(inputClass, className)}
      value={text}
      step={step}
      min={min}
      max={max}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
