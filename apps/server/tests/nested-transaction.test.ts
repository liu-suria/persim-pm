import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { afterCommit, afterTransaction, runTransaction } from '../src/db/connection.js';

function memoryDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (v TEXT NOT NULL)');
  return db;
}

function values(db: DatabaseSync) {
  return (db.prepare('SELECT v FROM t ORDER BY rowid').all() as Array<{ v: string }>).map(r => r.v);
}

test('nested runTransaction commits through a savepoint; effects wait for the outermost COMMIT', () => {
  const db = memoryDb();
  const log: string[] = [];
  runTransaction(db, () => {
    db.prepare('INSERT INTO t VALUES (?)').run('outer');
    afterCommit(db, () => log.push('outer-commit'));
    const inner = runTransaction(db, () => {
      db.prepare('INSERT INTO t VALUES (?)').run('inner');
      afterCommit(db, () => log.push('inner-commit'));
      afterTransaction(db, () => log.push('inner-finished'));
      return 42;
    });
    assert.equal(inner, 42);
    assert.deepEqual(log, [], 'no effect runs before the outermost commit');
    assert.equal(db.isTransaction, true);
  });
  assert.equal(db.isTransaction, false);
  assert.deepEqual(values(db), ['outer', 'inner']);
  assert.deepEqual(log, ['inner-finished', 'outer-commit', 'inner-commit']);
});

test('a failed nested call rolls back only its savepoint and drops its own afterCommit effects', () => {
  const db = memoryDb();
  const log: string[] = [];
  runTransaction(db, () => {
    db.prepare('INSERT INTO t VALUES (?)').run('kept');
    afterCommit(db, () => log.push('outer-commit'));
    assert.throws(() => runTransaction(db, () => {
      db.prepare('INSERT INTO t VALUES (?)').run('dropped');
      afterCommit(db, () => log.push('dropped-commit'));
      afterTransaction(db, () => log.push('refusal-audit'));
      throw new Error('refused');
    }, () => log.push('before-rollback')), /refused/);
    assert.deepEqual(values(db), ['kept']);
    db.prepare('INSERT INTO t VALUES (?)').run('after');
  });
  assert.deepEqual(values(db), ['kept', 'after']);
  assert.deepEqual(log, ['before-rollback', 'refusal-audit', 'outer-commit']);
});

test('an outer rollback discards committed savepoints and their effects but still runs afterTransaction', () => {
  const db = memoryDb();
  const log: string[] = [];
  assert.throws(() => runTransaction(db, () => {
    runTransaction(db, () => {
      db.prepare('INSERT INTO t VALUES (?)').run('inner');
      afterCommit(db, () => log.push('inner-commit'));
      afterTransaction(db, () => log.push('inner-finished'));
    });
    throw new Error('outer fails');
  }), /outer fails/);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(values(db), []);
  assert.deepEqual(log, ['inner-finished']);
});

test('three levels: a middle savepoint rollback also drops its committed child', () => {
  const db = memoryDb();
  const log: string[] = [];
  runTransaction(db, () => {
    try {
      runTransaction(db, () => {
        runTransaction(db, () => {
          db.prepare('INSERT INTO t VALUES (?)').run('grandchild');
          afterCommit(db, () => log.push('grandchild-commit'));
        });
        throw new Error('middle');
      });
    } catch { /* refused middle step */ }
    db.prepare('INSERT INTO t VALUES (?)').run('top');
    afterCommit(db, () => log.push('top-commit'));
  });
  assert.deepEqual(values(db), ['top']);
  assert.deepEqual(log, ['top-commit']);
});

test('runTransaction inside a transaction opened by hand keeps its writes atomic but refuses commit effects', () => {
  const db = memoryDb();
  const log: string[] = [];
  db.exec('BEGIN');
  runTransaction(db, () => {
    db.prepare('INSERT INTO t VALUES (?)').run('x');
  });
  // Releasing the savepoint is not the commit: an effect registered here would fire before an
  // outer ROLLBACK, so it is refused and the savepoint's writes are undone.
  assert.throws(() =>
    runTransaction(db, () => {
      db.prepare('INSERT INTO t VALUES (?)').run('y');
      afterCommit(db, () => log.push('commit'));
    })
  , /手动开启/);
  assert.throws(() => afterTransaction(db, () => log.push('finished')), /手动开启/);
  db.exec('ROLLBACK');
  assert.deepEqual(log, []);
  assert.deepEqual(values(db), []);
});
