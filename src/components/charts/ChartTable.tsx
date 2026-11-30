import React from 'react';

export interface ChartTableProps {
  caption: string;
  headers: [string, string];
  rows: readonly (readonly [string, string])[];
}

/** The data behind a chart as a screen-reader-only table: the drawing itself is `aria-hidden`. */
export const ChartTable = React.memo(function ChartTable({ caption, headers, rows }: ChartTableProps) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{headers[0]}</th>
          <th scope="col">{headers[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, value], i) => (
          <tr key={`${i}-${name}`}>
            <th scope="row">{name}</th>
            <td>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
});
