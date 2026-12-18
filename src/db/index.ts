import fs from 'node:fs';
import path from 'node:path';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _mockTables: Map<string, Record<string, unknown>[]> | undefined;
  var _mockSequences: Map<string, number> | undefined;
  var _mockLoadedFromDisk: boolean | undefined;
}

const DB_FILE_PATH = path.resolve(process.cwd(), 'storage', 'campusconnect-db.json');

function isDatabaseConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST &&
      process.env.SQL_USER &&
      process.env.SQL_DB_NAME
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

// Persistent file-backed Drizzle store used when external SQL is not configured
function createInMemoryDrizzleMock() {
  if (!global._mockTables) global._mockTables = new Map();
  if (!global._mockSequences) global._mockSequences = new Map();
  const tablesStore = global._mockTables;
  const sequences = global._mockSequences;

  const DATE_KEYS = new Set(['createdAt', 'updatedAt', 'reviewedAt']);

  if (!global._mockLoadedFromDisk) {
    global._mockLoadedFromDisk = true;
    try {
      if (fs.existsSync(DB_FILE_PATH)) {
        const raw = fs.readFileSync(DB_FILE_PATH, 'utf8');
        const parsed = JSON.parse(raw, (key, value) => {
          if (DATE_KEYS.has(key) && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
            const d = new Date(value);
            return Number.isNaN(d.getTime()) ? value : d;
          }
          return value;
        }) as {
          tables?: Record<string, Record<string, unknown>[]>;
          sequences?: Record<string, number>;
        };
        if (parsed.tables) {
          for (const [k, v] of Object.entries(parsed.tables)) {
            if (Array.isArray(v)) tablesStore.set(k, v);
          }
        }
        if (parsed.sequences) {
          for (const [k, v] of Object.entries(parsed.sequences)) {
            if (typeof v === 'number') sequences.set(k, v);
          }
        }
      }
    } catch (err) {
      console.warn('[AI Studio] Could not load persisted database file:', err);
    }
  }

  const persistToDisk = () => {
    try {
      const dir = path.dirname(DB_FILE_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload = JSON.stringify({
        tables: Object.fromEntries(tablesStore.entries()),
        sequences: Object.fromEntries(sequences.entries()),
      });
      const tmpPath = `${DB_FILE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, DB_FILE_PATH);
    } catch (err) {
      console.warn('[AI Studio] Failed to persist database to disk:', err);
    }
  };

  const getRows = (table: any): Record<string, unknown>[] => {
    const name = getTableName(table);
    let rows = tablesStore.get(name);
    if (!rows) {
      rows = [];
      tablesStore.set(name, rows);
    }
    return rows;
  };

  const getColMap = (table: any) => {
    const cols = getTableColumns(table) as Record<string, any>;
    const sqlToJs = new Map<string, string>();
    for (const [jsKey, col] of Object.entries(cols)) {
      sqlToJs.set(col.name, jsKey);
    }
    return { cols, sqlToJs };
  };

  const nextSeq = (tableName: string, key: string) => {
    const seqKey = `${tableName}.${key}`;
    const next = (sequences.get(seqKey) ?? 0) + 1;
    sequences.set(seqKey, next);
    return next;
  };

  const cloneVal = (v: unknown) => {
    if (v === null || v === undefined || typeof v !== 'object') return v;
    if (v instanceof Date) return new Date(v.getTime());
    return structuredClone(v);
  };

  const buildRowWithDefaults = (table: any, input: Record<string, unknown>) => {
    const tableName = getTableName(table);
    const { cols } = getColMap(table);
    const row: Record<string, unknown> = {};
    for (const [jsKey, col] of Object.entries(cols)) {
      if (input[jsKey] !== undefined) {
        row[jsKey] = cloneVal(input[jsKey]);
      } else if (col.columnType === 'PgSerial') {
        row[jsKey] = nextSeq(tableName, jsKey);
      } else if (col.dataType === 'date' && col.hasDefault) {
        row[jsKey] = new Date();
      } else if (col.default !== undefined) {
        row[jsKey] = cloneVal(col.default);
      } else if (typeof col.defaultFn === 'function') {
        row[jsKey] = col.defaultFn();
      } else {
        row[jsKey] = null;
      }
    }
    return row;
  };

  const extractParamValue = (chunk: any): unknown => {
    if (chunk && typeof chunk === 'object' && 'value' in chunk) {
      return chunk.value;
    }
    return chunk;
  };

  const isColumnChunk = (chunk: any): boolean => {
    return Boolean(chunk && typeof chunk === 'object' && 'name' in chunk && 'table' in chunk);
  };

  const isSqlChunk = (chunk: any): boolean => {
    return Boolean(chunk && typeof chunk === 'object' && Array.isArray(chunk.queryChunks));
  };

  const isStringChunk = (chunk: any): boolean => {
    return Boolean(chunk && typeof chunk === 'object' && Array.isArray(chunk.value) && !('name' in chunk));
  };

  const evalCondition = (
    cond: any,
    row: Record<string, unknown>,
    sqlToJs: Map<string, string>
  ): boolean => {
    if (!cond) return true;
    const chunks: any[] = cond.queryChunks;
    if (!Array.isArray(chunks)) return true;

    const stringTexts = chunks
      .filter(isStringChunk)
      .map((c) => c.value.join(''));

    if (stringTexts.some((t) => t === ' and ')) {
      const subSqls = chunks.filter(isSqlChunk);
      return subSqls.every((sub) => evalCondition(sub, row, sqlToJs));
    }
    if (stringTexts.some((t) => t === ' or ')) {
      const subSqls = chunks.filter(isSqlChunk);
      return subSqls.some((sub) => evalCondition(sub, row, sqlToJs));
    }
    if (chunks.length === 3 && stringTexts[0] === '(' && isSqlChunk(chunks[1])) {
      return evalCondition(chunks[1], row, sqlToJs);
    }

    const colChunk = chunks.find(isColumnChunk);
    if (!colChunk) {
      const nested = chunks.find(isSqlChunk);
      return nested ? evalCondition(nested, row, sqlToJs) : true;
    }

    const jsKey = sqlToJs.get(colChunk.name) ?? colChunk.name;
    const rowVal = row[jsKey];

    if (stringTexts.some((t) => t.includes(' in '))) {
      const arrChunk = chunks.find((c) => Array.isArray(c));
      if (!arrChunk) return false;
      const vals = arrChunk.map(extractParamValue);
      return vals.includes(rowVal);
    }

    const paramChunk = chunks.find((c) => c && typeof c === 'object' && 'value' in c && !Array.isArray(c.value));
    const targetVal = extractParamValue(paramChunk);

    if (stringTexts.some((t) => t.includes(' = '))) {
      return rowVal === targetVal;
    }
    if (stringTexts.some((t) => t.includes(' != ') || t.includes(' <> '))) {
      return rowVal !== targetVal;
    }
    if (stringTexts.some((t) => t.includes(' >= '))) {
      return (rowVal as any) >= (targetVal as any);
    }
    if (stringTexts.some((t) => t.includes(' <= '))) {
      return (rowVal as any) <= (targetVal as any);
    }
    if (stringTexts.some((t) => t.includes(' > '))) {
      return (rowVal as any) > (targetVal as any);
    }
    if (stringTexts.some((t) => t.includes(' < '))) {
      return (rowVal as any) < (targetVal as any);
    }
    return true;
  };

  const sortRows = (
    rows: Record<string, unknown>[],
    orderArgs: any[],
    sqlToJs: Map<string, string>
  ) => {
    if (!orderArgs.length) return rows;
    const specs = orderArgs.map((arg) => {
      if (isColumnChunk(arg)) {
        return { jsKey: sqlToJs.get(arg.name) ?? arg.name, desc: false };
      }
      if (isSqlChunk(arg)) {
        const col = arg.queryChunks.find(isColumnChunk);
        const descFlag = arg.queryChunks.some(
          (c: any) => isStringChunk(c) && c.value.join('').toLowerCase().includes('desc')
        );
        return {
          jsKey: col ? sqlToJs.get(col.name) ?? col.name : 'id',
          desc: descFlag,
        };
      }
      return { jsKey: 'id', desc: false };
    });

    return [...rows].sort((a, b) => {
      for (const { jsKey, desc } of specs) {
        let av = a[jsKey];
        let bv = b[jsKey];
        if (av instanceof Date) av = av.getTime();
        if (bv instanceof Date) bv = bv.getTime();
        if (av === bv) continue;
        if (av === null || av === undefined) return desc ? 1 : -1;
        if (bv === null || bv === undefined) return desc ? -1 : 1;
        const cmp = av < bv ? -1 : 1;
        return desc ? -cmp : cmp;
      }
      return 0;
    });
  };

  const COMPOSITE_UNIQUE_KEYS: Record<string, string[]> = {
    post_likes: ['postId', 'userId'],
    saved_posts: ['postId', 'userId'],
    connections: ['requesterId', 'recipientId'],
    followers: ['followerId', 'followingId'],
    leader_room_members: ['roomId', 'userId'],
    club_memberships: ['clubId', 'userId'],
    club_event_registrations: ['eventId', 'userId'],
    team_members: ['teamId', 'userId'],
  };

  const findConflictingRow = (
    table: any,
    rows: Record<string, unknown>[],
    candidate: Record<string, unknown>,
    targetCols?: any
  ) => {
    const tableName = getTableName(table);
    const { cols, sqlToJs } = getColMap(table);
    if (targetCols) {
      const targetList = Array.isArray(targetCols) ? targetCols : [targetCols];
      const targetKeys = targetList.map((c: any) => sqlToJs.get(c.name) ?? c.name);
      return rows.find((r) => targetKeys.every((k) => r[k] === candidate[k]));
    }
    const composite = COMPOSITE_UNIQUE_KEYS[tableName];
    if (composite) {
      const match = rows.find((r) => composite.every((k) => r[k] === candidate[k]));
      if (match) return match;
    }
    const uniqueKeys = Object.entries(cols)
      .filter(([, c]) => c.isUnique || c.primary)
      .map(([k]) => k);
    for (const k of uniqueKeys) {
      if (candidate[k] !== undefined && candidate[k] !== null) {
        const match = rows.find((r) => r[k] === candidate[k]);
        if (match) return match;
      }
    }
    return undefined;
  };

  return {
    select() {
      return {
        from(table: any) {
          let whereCond: any = null;
          let orderArgs: any[] = [];
          let limitCount: number | null = null;

          const execute = () => {
            const { sqlToJs } = getColMap(table);
            let result = getRows(table).filter((r) => evalCondition(whereCond, r, sqlToJs));
            if (orderArgs.length) {
              result = sortRows(result, orderArgs, sqlToJs);
            }
            if (limitCount !== null) {
              result = result.slice(0, limitCount);
            }
            return result.map((r) => cloneVal(r) as Record<string, unknown>);
          };

          const builder: any = {
            where(cond: any) {
              whereCond = cond;
              return builder;
            },
            orderBy(...args: any[]) {
              orderArgs = args;
              return builder;
            },
            limit(n: number) {
              limitCount = n;
              return builder;
            },
            then(resolve: (v: any) => any, reject?: (e: any) => any) {
              return Promise.resolve().then(execute).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },

    insert(table: any) {
      return {
        values(rawValues: Record<string, unknown> | Record<string, unknown>[]) {
          const items = Array.isArray(rawValues) ? rawValues : [rawValues];
          let conflictMode: 'none' | 'nothing' | 'update' = 'none';
          let conflictTarget: any = null;
          let conflictSet: Record<string, unknown> | null = null;

          const execute = () => {
            const rows = getRows(table);
            const affected: Record<string, unknown>[] = [];
            for (const item of items) {
              if (conflictMode === 'nothing') {
                const existing = findConflictingRow(table, rows, item);
                if (existing) continue;
              } else if (conflictMode === 'update') {
                const existing = findConflictingRow(table, rows, item, conflictTarget);
                if (existing && conflictSet) {
                  for (const [k, v] of Object.entries(conflictSet)) {
                    if (v !== undefined) existing[k] = cloneVal(v);
                  }
                  affected.push(cloneVal(existing) as Record<string, unknown>);
                  continue;
                }
              }
              const row = buildRowWithDefaults(table, item);
              rows.push(row);
              affected.push(cloneVal(row) as Record<string, unknown>);
            }
            if (affected.length > 0) persistToDisk();
            return affected;
          };

          const builder: any = {
            onConflictDoNothing() {
              conflictMode = 'nothing';
              return builder;
            },
            onConflictDoUpdate(opts: { target: any; set: Record<string, unknown> }) {
              conflictMode = 'update';
              conflictTarget = opts.target;
              conflictSet = opts.set;
              return builder;
            },
            returning() {
              return builder;
            },
            then(resolve: (v: any) => any, reject?: (e: any) => any) {
              return Promise.resolve().then(execute).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },

    update(table: any) {
      return {
        set(patch: Record<string, unknown>) {
          let whereCond: any = null;

          const execute = () => {
            const { sqlToJs } = getColMap(table);
            const rows = getRows(table);
            const updated: Record<string, unknown>[] = [];
            for (const row of rows) {
              if (evalCondition(whereCond, row, sqlToJs)) {
                for (const [k, v] of Object.entries(patch)) {
                  if (v !== undefined) {
                    row[k] = cloneVal(v);
                  }
                }
                updated.push(cloneVal(row) as Record<string, unknown>);
              }
            }
            if (updated.length > 0) persistToDisk();
            return updated;
          };

          const builder: any = {
            where(cond: any) {
              whereCond = cond;
              return builder;
            },
            returning() {
              return builder;
            },
            then(resolve: (v: any) => any, reject?: (e: any) => any) {
              return Promise.resolve().then(execute).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },

    delete(table: any) {
      let whereCond: any = null;

      const execute = () => {
        const { sqlToJs } = getColMap(table);
        const rows = getRows(table);
        const deleted: Record<string, unknown>[] = [];
        const remaining: Record<string, unknown>[] = [];
        for (const row of rows) {
          if (evalCondition(whereCond, row, sqlToJs)) {
            deleted.push(cloneVal(row) as Record<string, unknown>);
          } else {
            remaining.push(row);
          }
        }
        tablesStore.set(getTableName(table), remaining);
        if (deleted.length > 0) persistToDisk();
        return deleted;
      };

      const builder: any = {
        where(cond: any) {
          whereCond = cond;
          return builder;
        },
        returning() {
          return builder;
        },
        then(resolve: (v: any) => any, reject?: (e: any) => any) {
          return Promise.resolve().then(execute).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

let db: ReturnType<typeof drizzle<typeof schema>>;
if (isDatabaseConfigured()) {
  try {
    const pool = createPool();
    db = drizzle(pool, { schema });
  } catch {
    console.warn('[AI Studio] Database not connected — using in-memory Drizzle mock');
    db = createInMemoryDrizzleMock() as unknown as ReturnType<typeof drizzle<typeof schema>>;
  }
} else {
  console.warn('[AI Studio] SQL_HOST not set — using in-memory Drizzle mock (data resets on restart)');
  db = createInMemoryDrizzleMock() as unknown as ReturnType<typeof drizzle<typeof schema>>;
}

export { db };

