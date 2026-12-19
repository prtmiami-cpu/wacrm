// In-memory stand-in for the service-role Supabase client, enough
// for the billing routes: select/eq/maybeSingle, update/eq,
// insert (with primary-key conflicts) and delete/eq.
type Row = Record<string, unknown>

export function createFakeAdmin(tables: Record<string, Row[]>) {
  const failures: Record<string, { code: string; message: string } | null> = {}
  return {
    tables,
    failures,
    from(table: string) {
      const rows = (tables[table] ??= [])
      return {
        select() {
          const filters: [string, unknown][] = []
          const q = {
            eq(col: string, val: unknown) {
              filters.push([col, val])
              return q
            },
            async maybeSingle() {
              const row = rows.find((r) => filters.every(([c, v]) => r[c] === v))
              return { data: row ? { ...row } : null, error: null }
            },
          }
          return q
        },
        update(patch: Row) {
          return {
            async eq(col: string, val: unknown) {
              const err = failures[`${table}.update`]
              if (err) return { error: err }
              rows.filter((r) => r[col] === val).forEach((r) => Object.assign(r, patch))
              return { error: null }
            },
          }
        },
        async insert(row: Row) {
          if (rows.some((r) => r.id === row.id)) {
            return { error: { code: '23505', message: 'duplicate' } }
          }
          rows.push({ ...row })
          return { error: null }
        },
        delete() {
          return {
            async eq(col: string, val: unknown) {
              for (let i = rows.length - 1; i >= 0; i--) if (rows[i][col] === val) rows.splice(i, 1)
              return { error: null }
            },
          }
        },
      }
    },
  }
}
