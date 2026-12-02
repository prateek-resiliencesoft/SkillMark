declare module "node:sqlite" {
  export type SqliteInputValue = string | number | bigint | Uint8Array | null;

  export interface StatementSync {
    all(...params: SqliteInputValue[]): Record<string, unknown>[];
    get(...params: SqliteInputValue[]): Record<string, unknown> | undefined;
    run(...params: SqliteInputValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  }

  export class DatabaseSync {
    constructor(path: string, options?: { open?: boolean; readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
