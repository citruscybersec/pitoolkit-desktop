import type { Key, ReactNode } from 'react';

export interface TableColumn<T> {
  /** Unique within the table. */
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  /** Right-aligned with even digits, for amounts, sizes and counts. */
  numeric?: boolean;
  /** Extra class for this column's cells. */
  className?: string;
  /**
   * For a column the PI can sort by (its `header` is then a button): how the
   * rows are sorted by it now. Told to screen readers.
   */
  sort?: 'ascending' | 'descending' | 'none';
}

export interface TableProps<T> {
  columns: TableColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => Key;
  /** Read by screen readers; not shown. */
  caption?: string;
  /** Extra class for a row, e.g. to mark it overdue. */
  rowClassName?: (row: T) => string | undefined;
}

/**
 * A table inside a card. Show an `EmptyState` instead when there are no
 * rows; this component does not decide what an empty list should say.
 */
export function Table<T>({ columns, rows, rowKey, caption, rowClassName }: TableProps<T>) {
  const cellClass = (column: TableColumn<T>) =>
    [column.numeric && 'numeric', column.className].filter(Boolean).join(' ') || undefined;
  return (
    <div className="card table-card">
      <table>
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={cellClass(column)} aria-sort={column.sort}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className={rowClassName?.(row)}>
              {columns.map((column) => (
                <td key={column.key} className={cellClass(column)}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
