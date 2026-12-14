// Guard: `action` is the route name. call() (js/api.js) and admin.html's
// call() build { action: route, ...params }, so a param called `action`
// replaces the route and the request 404s ('Action "remove" not found').
// Decisions travel as `op`. This scan fails on a new collision either side.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const files = (dir, re) => { try { return readdirSync(join(root, dir)).filter((f) => re.test(f) && !f.startsWith('_') && !f.includes('.test.')).map((f) => join(dir, f)) } catch { return [] } }

test('no client call sends an `action` param other than its own route name', () => {
  const bad = []
  for (const f of [...files('js', /\.js$/), ...files('public/js', /\.js$/), ...files('.', /\.html$/)]) {
    const src = readFileSync(join(root, f), 'utf8')
    // call('route', { … action … }) on one line
    for (const m of src.matchAll(/\bcall\(\s*['"]([A-Za-z]+)['"]\s*,\s*\{([^}]*)\}/g)) {
      const own = m[2].match(/\baction\s*:\s*['"]([A-Za-z]+)['"]/)
      if (/(^|[{,])\s*action\s*(:|,|$)/.test(m[2]) && !(own && own[1] === m[1])) bad.push(`${f}: call('${m[1]}', { ${m[2].trim()} })`)
    }
    // a params object built first, then passed to call(…, params)
    for (const m of src.matchAll(/const (params|payload|body)\s*=\s*\{([^}]*)\}/g)) {
      if (!/(^|[{,])\s*action\s*:/.test(m[2])) continue
      if (/\.\.\.(params|extra)|JSON\.stringify/.test(m[0]) || /action\s*:\s*['"]/.test(m[2])) continue // the helpers themselves / literal route
      bad.push(`${f}: ${m[0].slice(0, 120)}`)
    }
  }
  assert.deepEqual(bad, [])
})

test('no server handler reads the decision from params.action', () => {
  const dir = 'supabase/functions/op-reconnect/lib'
  const bad = []
  for (const f of files(dir, /\.(ts|js)$/)) {
    const src = readFileSync(join(root, f), 'utf8')
    src.split('\n').forEach((line, i) => { if (/\b(params|p)\??\.action\b/.test(line) && !/route name/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim()}`) })
  }
  assert.deepEqual(bad, [])
})
