"use client";

import { useId, useState } from "react";
import { ArrowDown, ArrowUp, FlaskConical, Plus, X } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { NumberField } from "@/components/lite/number-field";
import { $lite } from "@/store/subjects";
import { updateLiteConfig } from "@/store/actions/lite";
import { ARMATA_KINDS, type ArmataKind } from "@/lib/lite/armata/kinds";
import {
  ACTION_WORDS,
  CONDITIONS_MAX,
  EXTRA_WORDS,
  OTHERWISE_ACTIONS,
  OTHERWISE_WORDS,
  RULE_ACTIONS,
  RULE_EXTRAS,
  RULE_INPUT_KEYS,
  RULE_INPUTS,
  RULE_PRESETS,
  RULE_SETS_MAX,
  RULES_MAX,
  SAY_MAX,
  firstMatch,
  ruleWords,
  type RuleCondition,
  type RuleInput,
  type RuleInputInfo,
  type RuleSet,
  type RuleValues,
  type UnitRule,
} from "@/lib/lite/armata/rules";
import { cn } from "@/lib/utils";

/**
 * #945, the rule builder (the owner's ask: "visually build deterministic rules for how a unit behaves"): on Training's
 * settings card, rule sets saved with the networks (`config.ruleSets`), each for some kinds of unit, its rows read
 * top to bottom (the first whose conditions all hold decides), an "otherwise", and a tester: set what a unit sees,
 * see which row it plays. Its kinds' units then play by it in training, evaluation, the home battle and live agents.
 */

const KIND_LABELS: Record<ArmataKind, string> = { infantry: "Infantry", tank: "Tanks", helicopter: "Helicopters", transport: "IFVs", artillery: "Artillery", airDefense: "Air defence", supply: "Supply", aircraft: "Jets" };
const control = "h-7 rounded-md border bg-background px-1.5 text-xs";
const iconButton = "inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30";

const info = (input: RuleInput): RuleInputInfo => RULE_INPUTS[input];
/** a new condition on an input: a flag's "yes", a number's "below" its middle */
const conditionOn = (input: RuleInput): RuleCondition => {
  const about = info(input);
  return about.kind === "flag" ? { input, op: "=", value: 1 } : { input, op: "<", value: Math.round(((about.min + about.max) / 2) / about.step) * about.step };
};

export function RulesEditor() {
  const [config] = useDeepSubject($lite, "config");
  const sets = config.ruleSets ?? [];
  const [preset, setPreset] = useState("Apache");
  const id = useId();
  const save = (next: RuleSet[]) => updateLiteConfig({ ruleSets: next });
  const change = (index: number, next: RuleSet | null) => save(next ? sets.map((set, at) => (at === index ? next : set)) : sets.filter((_, at) => at !== index));
  return (
    <fieldset className="flex min-w-0 basis-full flex-col gap-2">
      <legend className="text-sm" title="A kind's units played by rows you write instead of their network, in training, evaluation, the home battle and live agents">
        Unit rules: built by hand
      </legend>
      <p className="text-xs text-muted-foreground">
        Each set plays the units of the kinds it names (instead of their network): its rows are read top to bottom and the first whose
        conditions all hold decides; none, its &ldquo;otherwise&rdquo;. Saved with the networks.
      </p>
      {sets.map((set, index) => (
        <RuleSetCard key={index} set={set} taken={sets.flatMap((other, at) => (at === index ? [] : other.kinds))} onChange={(next) => change(index, next)} />
      ))}
      {sets.length < RULE_SETS_MAX && (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`${id}-preset`} className="text-xs text-muted-foreground">
            New set from
          </label>
          <select id={`${id}-preset`} className={control} value={preset} onChange={(event) => setPreset(event.target.value)}>
            {Object.keys(RULE_PRESETS).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button type="button" className={cn(control, "inline-flex items-center gap-1 hover:bg-muted")} onClick={() => save([...sets, RULE_PRESETS[preset]!()])}>
            <Plus aria-hidden className="size-3.5" /> Add
          </button>
        </div>
      )}
    </fieldset>
  );
}

function RuleSetCard({ set, taken, onChange }: { set: RuleSet; taken: ArmataKind[]; onChange: (next: RuleSet | null) => void }) {
  const id = useId();
  const [testing, setTesting] = useState(false);
  const [values, setValues] = useState<Partial<RuleValues>>({ life: 100, ammunition: 100, enemyKm: 2 });
  const fired = testing ? firstMatch(set, values) : null;
  const rule = (index: number, next: UnitRule | null) => onChange({ ...set, rules: next ? set.rules.map((each, at) => (at === index ? next : each)) : set.rules.filter((_, at) => at !== index) });
  const move = (index: number, by: number) => {
    const rules = set.rules.slice();
    const [moved] = rules.splice(index, 1);
    rules.splice(index + by, 0, moved!);
    onChange({ ...set, rules });
  };
  const toggleKind = (kind: ArmataKind) => {
    const kinds = set.kinds.includes(kind) ? set.kinds.filter((each) => each !== kind) : [...set.kinds, kind];
    if (kinds.length) onChange({ ...set, kinds });
  };
  const used = [...new Set(set.rules.flatMap((each) => each.when.map((condition) => condition.input)))];
  return (
    <section aria-label={`Rule set ${set.name}`} className="flex flex-col gap-2 rounded-md border p-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`${id}-name`}>
          Name
        </label>
        <input
          id={`${id}-name`}
          key={set.name}
          className={cn(control, "w-36 font-medium")}
          defaultValue={set.name}
          maxLength={40}
          onBlur={(event) => event.target.value.trim() && event.target.value.trim() !== set.name && onChange({ ...set, name: event.target.value.trim() })}
        />
        <span className="text-xs text-muted-foreground">plays</span>
        {ARMATA_KINDS.map((kind) => (
          <label key={kind} className={cn("flex items-center gap-1 text-xs", taken.includes(kind) && !set.kinds.includes(kind) && "opacity-40")} title={taken.includes(kind) ? "another set plays these too: the first set listed wins" : undefined}>
            <input type="checkbox" checked={set.kinds.includes(kind)} onChange={() => toggleKind(kind)} />
            {KIND_LABELS[kind]}
          </label>
        ))}
        <span className="ml-auto flex items-center gap-1">
          <button
            type="button"
            className={cn(control, "inline-flex items-center gap-1 border-[#d39a2c]/60 font-medium hover:bg-[#d39a2c]/10", testing && "bg-[#d39a2c]/15")}
            onClick={() => setTesting(!testing)}
            aria-pressed={testing}
            title="Set what a unit sees and see which row it plays (the row lights up)"
          >
            <FlaskConical aria-hidden className="size-3.5" /> {testing ? "Close the test" : "Test these rules"}
          </button>
          <button type="button" className={iconButton} onClick={() => onChange(null)} aria-label={`Remove the set ${set.name}`} title="Remove this set">
            <X aria-hidden className="size-3.5" />
          </button>
        </span>
      </div>

      {testing && (
        <div className="flex flex-col gap-1.5 rounded border border-dashed border-[#d39a2c]/60 p-2 text-xs">
          <p className="text-muted-foreground">
            What the unit sees: {used.length ? "the inputs these rows read" : "no row reads anything yet"}. It plays{" "}
            <span className="font-medium text-foreground">
              {fired === null ? "" : fired >= 0 ? `row ${fired + 1}: ${ruleWords(set.rules[fired]!)}` : `otherwise: ${set.otherwiseSay?.trim() || OTHERWISE_WORDS[set.otherwise]}`}
            </span>
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {used.map((input) => (
              <TestInput key={input} input={input} value={values[input] ?? 0} onChange={(value) => setValues({ ...values, [input]: value })} />
            ))}
          </div>
        </div>
      )}

      <ol className="flex flex-col gap-1.5">
        {set.rules.map((each, index) => (
          <li key={index} className={cn("flex flex-col gap-1 rounded border-l-2 border-transparent bg-muted/40 px-2 py-1.5", fired === index && "border-l-[#d39a2c] bg-[#d39a2c]/10")}>
            <RuleRow
              rule={each}
              index={index}
              onChange={(next) => rule(index, next)}
              onMove={(by) => move(index, by)}
              last={index === set.rules.length - 1}
            />
          </li>
        ))}
        <li className={cn("flex flex-wrap items-center gap-2 rounded border-l-2 border-transparent bg-muted/40 px-2 py-1.5 text-xs", fired === -1 && "border-l-[#d39a2c] bg-[#d39a2c]/10")}>
          <span className="font-medium">Otherwise</span>
          <ActionSelect id={`${id}-otherwise`} value={set.otherwise} actions={OTHERWISE_ACTIONS} words={OTHERWISE_WORDS} onChange={(otherwise) => onChange({ ...set, otherwise })} />
          <SayField value={set.otherwiseSay ?? ""} onCommit={(say) => onChange({ ...set, otherwiseSay: say || undefined })} />
        </li>
      </ol>
      {set.rules.length < RULES_MAX && (
        <button
          type="button"
          className={cn(control, "inline-flex w-fit items-center gap-1 hover:bg-muted")}
          onClick={() => onChange({ ...set, rules: [...set.rules, { when: [conditionOn("life")], then: "back" }] })}
        >
          <Plus aria-hidden className="size-3.5" /> Rule
        </button>
      )}

    </section>
  );
}

function RuleRow({ rule, index, onChange, onMove, last }: { rule: UnitRule; index: number; onChange: (next: UnitRule | null) => void; onMove: (by: number) => void; last: boolean }) {
  const id = useId();
  const condition = (at: number, next: RuleCondition | null) => onChange({ ...rule, when: next ? rule.when.map((each, i) => (i === at ? next : each)) : rule.when.filter((_, i) => i !== at) });
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="w-5 font-medium tabular-nums text-muted-foreground">{index + 1}</span>
        <span className="font-medium">IF</span>
        {rule.when.length === 0 && <span className="text-muted-foreground">always</span>}
        {rule.when.map((each, at) => (
          <span key={at} className="flex max-w-full min-w-0 items-center gap-1">
            {at > 0 && <span className="font-medium">AND</span>}
            <ConditionEditor condition={each} onChange={(next) => condition(at, next)} />
          </span>
        ))}
        {rule.when.length < CONDITIONS_MAX && (
          <button type="button" className={iconButton} onClick={() => onChange({ ...rule, when: [...rule.when, conditionOn("targetInRange")] })} aria-label="Add a condition" title="Add a condition (AND)">
            <Plus aria-hidden className="size-3.5" />
          </button>
        )}
        <span className="ml-auto flex items-center">
          <button type="button" className={iconButton} disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move row ${index + 1} up`}>
            <ArrowUp aria-hidden className="size-3.5" />
          </button>
          <button type="button" className={iconButton} disabled={last} onClick={() => onMove(1)} aria-label={`Move row ${index + 1} down`}>
            <ArrowDown aria-hidden className="size-3.5" />
          </button>
          <button type="button" className={iconButton} onClick={() => onChange(null)} aria-label={`Remove row ${index + 1}`}>
            <X aria-hidden className="size-3.5" />
          </button>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pl-6 text-xs">
        <span className="font-medium">THEN</span>
        <ActionSelect id={`${id}-then`} value={rule.then} actions={RULE_ACTIONS} onChange={(then) => onChange({ ...rule, then })} />
        {RULE_EXTRAS.map((extra) => (
          <label key={extra} className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={rule.also?.includes(extra) ?? false}
              onChange={(event) => {
                const also = event.target.checked ? [...(rule.also ?? []), extra] : (rule.also ?? []).filter((each) => each !== extra);
                onChange({ ...rule, also: also.length ? also : undefined });
              }}
            />
            {EXTRA_WORDS[extra]}
          </label>
        ))}
        <label htmlFor={`${id}-for`} className="text-muted-foreground" title="Once it fires, the unit keeps doing it this long, whatever else holds (0: only while it holds)">
          for
        </label>
        <span className="w-14">
          <NumberField id={`${id}-for`} value={rule.forS ?? 0} step={5} min={0} max={600} onCommit={(value) => onChange({ ...rule, forS: value > 0 ? value : undefined })} />
        </span>
        <span className="text-muted-foreground">s</span>
        <SayField value={rule.say ?? ""} onCommit={(say) => onChange({ ...rule, say: say || undefined })} />
      </div>
    </>
  );
}

function ConditionEditor({ condition, onChange }: { condition: RuleCondition; onChange: (next: RuleCondition | null) => void }) {
  const id = useId();
  const about = info(condition.input);
  return (
    <span className="flex max-w-full flex-wrap items-center gap-1 rounded bg-background px-1 py-0.5" title={about.hint}>
      <label className="sr-only" htmlFor={`${id}-input`}>
        Input
      </label>
      <select id={`${id}-input`} className={cn(control, "max-w-[10.5rem] min-w-0")} value={condition.input} onChange={(event) => onChange(conditionOn(event.target.value as RuleInput))}>
        {RULE_INPUT_KEYS.map((input) => (
          <option key={input} value={input}>
            {RULE_INPUTS[input].label}
          </option>
        ))}
      </select>
      {about.kind === "flag" ? (
        <select className={control} aria-label="Yes or no" value={condition.value > 0.5 ? "1" : "0"} onChange={(event) => onChange({ ...condition, op: "=", value: Number(event.target.value) })}>
          <option value="1">yes</option>
          <option value="0">no</option>
        </select>
      ) : (
        <>
          <select className={control} aria-label="Below or above" value={condition.op === ">" ? ">" : "<"} onChange={(event) => onChange({ ...condition, op: event.target.value as "<" | ">" })}>
            <option value="<">&lt;</option>
            <option value=">">&gt;</option>
          </select>
          <span className="w-16">
            <NumberField id={`${id}-value`} value={condition.value} step={about.step} min={about.min} max={about.max} onCommit={(value) => onChange({ ...condition, value })} />
          </span>
          {about.unit && <span className="text-muted-foreground">{about.unit}</span>}
        </>
      )}
      <button type="button" className={iconButton} onClick={() => onChange(null)} aria-label="Remove this condition">
        <X aria-hidden className="size-3" />
      </button>
    </span>
  );
}

function ActionSelect<A extends string>({
  id,
  value,
  onChange,
  actions,
  words = ACTION_WORDS as Record<string, string>,
}: {
  id: string;
  value: A;
  onChange: (action: A) => void;
  actions: readonly A[];
  words?: Record<string, string>;
}) {
  return (
    <>
      <label className="sr-only" htmlFor={id}>
        Action
      </label>
      <select id={id} className={cn(control, "font-medium")} value={value} onChange={(event) => onChange(event.target.value as A)}>
        {actions.map((action) => (
          <option key={action} value={action}>
            {words[action]}
          </option>
        ))}
      </select>
    </>
  );
}

/** What the watchers read over the unit (blank: said from the row). Saved when the field is left. */
function SayField({ value, onCommit }: { value: string; onCommit: (say: string) => void }) {
  return (
    <input
      key={value}
      className={cn(control, "min-w-0 flex-1 basis-40")}
      placeholder="label for watchers (optional)"
      aria-label="Label for watchers"
      defaultValue={value}
      maxLength={SAY_MAX}
      onBlur={(event) => event.target.value.trim() !== value && onCommit(event.target.value.trim())}
    />
  );
}

function TestInput({ input, value, onChange }: { input: RuleInput; value: number; onChange: (value: number) => void }) {
  const id = useId();
  const about = info(input);
  if (about.kind === "flag")
    return (
      <label className="flex items-center gap-1.5" title={about.hint}>
        <input type="checkbox" checked={value > 0.5} onChange={(event) => onChange(event.target.checked ? 1 : 0)} />
        {about.label}
      </label>
    );
  return (
    <label htmlFor={id} className="flex items-center gap-1.5" title={about.hint}>
      {about.label}
      <input id={id} type="range" min={about.min} max={about.max} step={about.step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="w-24" />
      <span className="w-12 tabular-nums">
        {value}
        {about.unit ? ` ${about.unit}` : ""}
      </span>
    </label>
  );
}
