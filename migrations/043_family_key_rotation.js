// 043 — a new family key after somebody leaves (ADDITIVE, idempotent). 22.12: the server stopped
// giving a removed person the family's documents, but they still had the key to them.
//
// - family_spaces.key_epoch: number of the current key. A document sealed with an older key is
//   refused, so a tab that slept through the change cannot spoil anything.
// - family_spaces.key_stale: somebody left and the key has not been changed yet.
// - family_space_members.dh_key: the member's private P-256 key wrapped with their vault key (the
//   public half is inside their encrypted family document, so the server never sees it).
// - family_space_members.key_box: the new family key sealed to that member until they open Finman.
module.exports = {
  name: '043_family_key_rotation',
  async up(db, { columnExists }) {
    for (const [table, col, type] of [
      ['family_spaces', 'key_epoch', 'INTEGER NOT NULL DEFAULT 0'], ['family_spaces', 'key_stale', 'INTEGER NOT NULL DEFAULT 0'],
      ['family_space_members', 'dh_key', 'TEXT'], ['family_space_members', 'key_box', 'TEXT'],
    ]) if (!(await columnExists(db, table, col))) await db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  },
};
