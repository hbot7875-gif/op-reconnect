// Test helper (not shipped): a small Supabase-client stand-in over PGlite, so
// server modules run their real queries against real migrations. Covers the
// query-builder calls the social identity paths use: select / insert /
// update / upsert / delete with eq, neq, is, in, gte, gt, lte, lt, like,
// not(col, 'is', null), order, limit, range, maybeSingle, single and
// { count: 'exact', head: true }. Records every table read in `reads`.

const ident = (c) => `"${String(c).trim().replace(/"/g, '')}"`
const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)

export function pgSupabase(db) {
  const reads = []
  function from(table) {
    const st = { table, op: 'select', cols: '*', where: [], params: [], order: [], limit: null, range: null, single: null, head: false, count: false, values: null, returning: false, conflict: null }
    const p = (v) => {
      if (Array.isArray(v)) { st.params.push(v.map(String)); return `$${st.params.length}::text[]` }
      if (isPlainObject(v)) { st.params.push(JSON.stringify(v)); return `$${st.params.length}::jsonb` }
      st.params.push(v); return `$${st.params.length}`
    }
    const w = (sql) => { st.where.push(sql); return b }
    const b = {
      select(cols = '*', opts = {}) {
        if (st.op === 'select') st.cols = cols
        else st.returning = cols
        if (opts.head) st.head = true
        if (opts.count) st.count = true
        return b
      },
      eq: (c, v) => w(`${ident(c)} = ${p(v)}`),
      neq: (c, v) => w(`${ident(c)} is distinct from ${p(v)}`),
      gt: (c, v) => w(`${ident(c)} > ${p(v)}`),
      gte: (c, v) => w(`${ident(c)} >= ${p(v)}`),
      lt: (c, v) => w(`${ident(c)} < ${p(v)}`),
      lte: (c, v) => w(`${ident(c)} <= ${p(v)}`),
      like: (c, v) => w(`${ident(c)} like ${p(v)}`),
      ilike: (c, v) => w(`${ident(c)} ilike ${p(v)}`),
      is: (c, v) => w(`${ident(c)} is ${v === null ? 'null' : v ? 'true' : 'false'}`),
      not: (c, op, v) => { if (op !== 'is') throw new Error(`shim: not(${op})`); return w(`${ident(c)} is not ${v === null ? 'null' : v}`) },
      in: (c, arr) => w(`${ident(c)}::text = any(${p(arr)})`),
      order: (c, { ascending = true } = {}) => { st.order.push(`${ident(c)} ${ascending ? 'asc' : 'desc'}`); return b },
      limit: (n) => { st.limit = n; return b },
      range: (a, z) => { st.range = [a, z]; return b },
      maybeSingle: () => { st.single = 'maybe'; return b },
      single: () => { st.single = 'one'; return b },
      update: (vals) => { st.op = 'update'; st.values = vals; return b },
      insert: (vals) => { st.op = 'insert'; st.values = vals; return b },
      upsert: (vals, opts = {}) => { st.op = 'upsert'; st.values = vals; st.conflict = opts.onConflict || null; return b },
      delete: () => { st.op = 'delete'; return b },
      then: (res, rej) => run().then(res, rej),
    }
    async function conflictCols() {
      if (st.conflict) return st.conflict.split(',').map((c) => ident(c))
      const r = await db.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = $1::regclass and i.indisprimary`, [table])
      return r.rows.map((x) => ident(x.attname))
    }
    async function run() {
      try {
        const where = st.where.length ? ` where ${st.where.join(' and ')}` : ''
        let sql
        if (st.op === 'select') {
          reads.push(table)
          const cols = st.head ? 'count(*)::int as n' : st.cols.split(',').map((c) => c.trim() === '*' ? '*' : ident(c)).join(', ')
          sql = `select ${cols} from ${ident(table)}${where}`
          if (!st.head && st.order.length) sql += ` order by ${st.order.join(', ')}`
          if (!st.head && st.range) sql += ` offset ${st.range[0]} limit ${st.range[1] - st.range[0] + 1}`
          else if (!st.head && st.limit != null) sql += ` limit ${st.limit}`
          const r = await db.query(sql, st.params)
          if (st.head) return { data: null, count: r.rows[0].n, error: null }
          let data = r.rows
          if (st.count) { const c = await db.query(`select count(*)::int as n from ${ident(table)}${where}`, st.params); return { data, count: c.rows[0].n, error: null } }
          if (st.single) {
            if (data.length > 1 || (st.single === 'one' && !data.length)) return { data: null, error: { message: 'single row expected' } }
            data = data[0] || null
          }
          return { data, error: null }
        }
        const ret = st.returning ? ` returning ${st.returning === '*' ? '*' : st.returning.split(',').map((c) => ident(c)).join(', ')}` : ''
        if (st.op === 'update') {
          const sets = Object.entries(st.values).map(([k, v]) => `${ident(k)} = ${p(v)}`)
          sql = `update ${ident(table)} set ${sets.join(', ')}${where}${ret}`
        } else if (st.op === 'delete') {
          sql = `delete from ${ident(table)}${where}${ret}`
        } else {
          const rows = Array.isArray(st.values) ? st.values : [st.values]
          const cols = Object.keys(rows[0])
          const vals = rows.map((r) => `(${cols.map((c) => p(r[c])).join(', ')})`)
          sql = `insert into ${ident(table)} (${cols.map(ident).join(', ')}) values ${vals.join(', ')}`
          if (st.op === 'upsert') {
            const cc = await conflictCols()
            const upd = cols.filter((c) => !cc.includes(ident(c))).map((c) => `${ident(c)} = excluded.${ident(c)}`)
            sql += ` on conflict (${cc.join(', ')}) do ${upd.length ? `update set ${upd.join(', ')}` : 'nothing'}`
          }
          sql += ret
        }
        const r = await db.query(sql, st.params)
        return { data: st.returning ? r.rows : null, error: null }
      } catch (e) {
        return { data: null, error: { message: e.message, code: e.code } }
      }
    }
    return b
  }
  async function rpc(name, args = {}) {
    const keys = Object.keys(args)
    try {
      const r = await db.query(`select * from ${ident(name)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')})`, keys.map((k) => args[k]))
      return { data: r.rows, error: null }
    } catch (e) { return { data: null, error: { message: e.message } } }
  }
  return { from, rpc, reads }
}
