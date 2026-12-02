export function Field(props: { id: string; label: string; type: string; autoComplete: string; minLength?: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-sm font-medium">
        {props.label}
      </label>
      <input
        id={props.id}
        name={props.id}
        type={props.type}
        autoComplete={props.autoComplete}
        minLength={props.minLength}
        required
        className="rounded-md border border-foreground/20 bg-transparent px-3 py-2 text-sm"
      />
    </div>
  );
}
