import type { ReactNode } from "react";

export type ResponsiveRecordColumn<Row> = {
  key: string;
  label: string;
  render: (row: Row, index: number) => ReactNode;
};

type ResponsiveRecordsProps<Row> = {
  caption: string;
  rows: readonly Row[];
  columns: readonly ResponsiveRecordColumn<Row>[];
  rowKey: (row: Row, index: number) => string;
  renderActions?: (row: Row, index: number) => ReactNode;
};

/**
 * Keeps data tables readable across breakpoints: full tabular layout on wide
 * screens, stacked definition-list cards on phones and tablets. Both layouts
 * share the same row data and renderers, so values and actions cannot drift.
 */
export function ResponsiveRecords<Row>({
  caption,
  rows,
  columns,
  rowKey,
  renderActions,
}: ResponsiveRecordsProps<Row>) {
  return (
    <>
      <div className="hidden min-w-0 lg:block">
        <div
          role="region"
          aria-label={caption + " table. Scroll horizontally to view all columns."}
          tabIndex={0}
          className="max-w-full overflow-x-auto overscroll-x-contain rounded-2xl border border-slate-200 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
        >
          <table className="w-full min-w-[44rem] text-left text-sm">
            <caption className="sr-only">{caption}</caption>
            <thead className="bg-slate-50 text-xs uppercase text-slate-600">
              <tr>
                {columns.map((column) => (
                  <th key={column.key} scope="col" className="px-3 py-3 align-top font-semibold">
                    {column.label}
                  </th>
                ))}
                {renderActions ? <th scope="col" className="px-3 py-3 align-top font-semibold">Actions</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={rowKey(row, index)} className="border-t border-slate-100 align-top">
                  {columns.map((column) => (
                    <td key={column.key} className="max-w-80 break-words px-3 py-3 align-top">
                      {column.render(row, index)}
                    </td>
                  ))}
                  {renderActions ? <td className="min-w-40 px-3 py-3 align-top">{renderActions(row, index)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div role="list" aria-label={caption} className="grid min-w-0 gap-3 lg:hidden">
        {rows.map((row, index) => (
          <article
            key={rowKey(row, index)}
            role="listitem"
            className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
              {columns.map((column) => (
                <div key={column.key} className="min-w-0">
                  <dt className="text-xs font-medium text-slate-500">{column.label}</dt>
                  <dd className="mt-1 min-w-0 break-words text-sm text-slate-900">{column.render(row, index)}</dd>
                </div>
              ))}
            </dl>
            {renderActions ? (
              <div className="mt-4 min-w-0 border-t border-slate-100 pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Actions</p>
                {renderActions(row, index)}
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </>
  );
}
