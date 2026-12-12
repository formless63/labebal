import type { ChangeReview } from "../../server/datasets";

export function ReviewChanges({ review }: { review: ChangeReview }) {
  return (
    <div className="space-y-1 rounded-md border p-2 text-xs">
      <p className="font-medium">{review.added} new · {review.updated} changed · {review.unchanged} unchanged · {review.missing} missing · {review.conflicts} conflicts</p>
      {review.missing > 0 && <p>{review.removed ? `All ${review.removed} previous rows will be replaced. Saved labels will be kept.` : "Missing rows will be kept."}</p>}
      {review.conflicts > 0 && <p className="text-destructive">Resolve duplicate or empty keys before continuing.</p>}
      {review.sample.length > 0 && <div className="max-h-40 overflow-auto">
        <table className="w-full table-fixed text-left">
          <thead><tr><th>Key / row</th><th>Column</th><th>Before</th><th>After</th></tr></thead>
          <tbody>{review.sample.map((change, index) => <tr className="border-t" key={index}>
            {[change.key, change.column, change.before, change.after].map((cell, i) => <td key={i} title={cell} className="truncate pr-2">{cell || "—"}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    </div>
  );
}
