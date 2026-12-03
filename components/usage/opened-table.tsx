import { DAYS_SHOWN, type Opened } from "@/lib/usage/store";

export const OPENED_ABOUT = "Counted when you arrive on a page; one that couldn't be saved isn't counted. Only the name of the feature, the day and a number are kept.";

/** Settings: "What you opened in the last 14 days". */
export function OpenedTable({ opened }: { opened: Opened }) {
  if (opened.status === "not_set_up") return <p className="text-sm text-muted-foreground">Counting isn&apos;t set up on this server yet.</p>;
  if (opened.status !== "ok") return <p className="text-sm text-muted-foreground">These counts couldn&apos;t be loaded just now. Reload to try again.</p>;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="opened">
      <p className="text-xs text-muted-foreground">{OPENED_ABOUT}</p>
      {opened.rows.length === 0 ? (
        <p className="text-sm">Nothing counted yet.</p>
      ) : (
        <table className="w-full table-fixed text-sm [overflow-wrap:anywhere]">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="w-1/2 py-1 pr-2 font-medium">Feature</th>
              <th scope="col" className="py-1 pr-2 text-right font-medium">Times</th>
              <th scope="col" className="py-1 text-right font-medium">Days of {DAYS_SHOWN}</th>
            </tr>
          </thead>
          <tbody>
            {opened.rows.map((row) => (
              <tr key={row.feature} className="border-t border-border/40">
                <th scope="row" className="py-1 pr-2 text-left font-normal">{row.label}</th>
                <td className="py-1 pr-2 text-right tabular-nums">{row.opens}</td>
                <td className="py-1 text-right tabular-nums">{row.days}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
