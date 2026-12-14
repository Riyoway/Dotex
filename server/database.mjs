import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
const migrations = new URL('../drizzle/', import.meta.url)

export function openDatabase(path) {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS dotex_migrations (name TEXT PRIMARY KEY)')
  const transaction = work => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  for (const name of readdirSync(migrations).filter(x => /^\d+_.*\.sql$/.test(x)).sort()) {
    transaction(() => {
      if (db.prepare('SELECT 1 FROM dotex_migrations WHERE name=?').get(name)) return
      db.exec(readFileSync(new URL(name, migrations), 'utf8'))
      db.prepare('INSERT INTO dotex_migrations VALUES (?)').run(name)
    })
  }
  return {
    prepare(sql) {
      const stmt = db.prepare(sql)
      const bind = (...args) => ({
        all: () => ({results:stmt.all(...args)}),
        first: () => stmt.get(...args) ?? null,
        run: () => ({meta:{changes:Number(stmt.run(...args).changes)}})
      })
      return {...bind(),bind}
    },
    batch: statements => transaction(() => statements.map(s => s.run())),
    close: () => db.close()
  }
}
