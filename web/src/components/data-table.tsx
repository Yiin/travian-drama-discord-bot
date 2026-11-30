import { useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type Row,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    /** Right-align numbers. */
    numeric?: boolean;
    /** Hide on the phone card list (the card already shows it). */
    hideOnCard?: boolean;
    className?: string;
  }
}

/**
 * The table every page uses (TanStack Table): click a header to sort, type to
 * filter, and below 640 px each row becomes a card. Pass `card` to design the
 * card; without it the card lists every column as label and value.
 */
export function DataTable<T>({
  data,
  columns,
  card,
  getRowId,
  filterPlaceholder,
  initialSort = [],
  empty,
  toolbar,
  onRowClick,
  className,
}: {
  data: T[];
  columns: ColumnDef<T, any>[];
  card?: (row: Row<T>) => React.ReactNode;
  getRowId?: (row: T) => string;
  /** Shows a filter box when set. */
  filterPlaceholder?: string;
  initialSort?: SortingState;
  empty?: React.ReactNode;
  toolbar?: React.ReactNode;
  onRowClick?: (row: T) => void;
  className?: string;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSort);
  const [filter, setFilter] = useState("");
  const table = useReactTable({
    data,
    columns,
    getRowId,
    state: { sorting, globalFilter: filter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });
  const rows = table.getRowModel().rows;

  return (
    <div className={cn("grid gap-3", className)}>
      {filterPlaceholder || toolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          {filterPlaceholder ? (
            <label className="relative min-w-0 flex-1 sm:max-w-xs">
              <span className="sr-only">{filterPlaceholder}</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={filterPlaceholder}
                className="h-9 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25"
              />
            </label>
          ) : null}
          {toolbar}
        </div>
      ) : null}

      {rows.length === 0 ? (
        (empty ?? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing here.</p>)
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border bg-card shadow-card sm:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id} className="border-b bg-muted/40">
                    {group.headers.map((header) => {
                      const meta = header.column.columnDef.meta;
                      const sorted = header.column.getIsSorted();
                      const canSort = header.column.getCanSort();
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                          className={cn("h-10 px-3 text-left text-xs font-medium text-muted-foreground", meta?.numeric && "text-right", meta?.className)}
                        >
                          {header.isPlaceholder ? null : canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className={cn("-mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-1 [@media(hover:hover)]:hover:text-foreground", meta?.numeric && "flex-row-reverse")}
                            >
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {sorted === "asc" ? <ArrowUp className="size-3.5" /> : sorted === "desc" ? <ArrowDown className="size-3.5" /> : <ChevronsUpDown className="size-3.5 opacity-40" />}
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    onKeyDown={onRowClick ? (e) => e.key === "Enter" && onRowClick(row.original) : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    className={cn("border-b transition-colors last:border-0", onRowClick && "cursor-pointer [@media(hover:hover)]:hover:bg-accent/50")}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const meta = cell.column.columnDef.meta;
                      return (
                        <td key={cell.id} className={cn("px-3 py-2.5 align-middle", meta?.numeric && "text-right tabular-nums", meta?.className)}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="grid gap-2 sm:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                {card ? (
                  card(row)
                ) : (
                  <div className="grid gap-1.5 rounded-lg border bg-card p-3 text-sm shadow-card">
                    {row
                      .getVisibleCells()
                      .filter((cell) => !cell.column.columnDef.meta?.hideOnCard)
                      .map((cell) => (
                        <div key={cell.id} className="flex items-center justify-between gap-3">
                          <span className="text-xs text-muted-foreground">
                            {typeof cell.column.columnDef.header === "string" ? cell.column.columnDef.header : cell.column.id}
                          </span>
                          <span className={cn("min-w-0 text-right", cell.column.columnDef.meta?.numeric && "tabular-nums")}>
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
