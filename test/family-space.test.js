// test/family-space.test.js — a family of encrypted accounts: two real people, one link, and a
// server that sees only ciphertext (routes/familySpace.js, services/familySpace.js, crypto.js).
'use strict';

const jwt = require('jsonwebtoken');
const { makeApp } = require('./helpers/app');
const C = require('../public/js/vault/crypto');

let ctx, db, config;
const b64 = (b) => Buffer.from(b).toString('base64');
const invId = () => Buffer.from(C.randomBytes(16)).toString('hex');

async function person(name) {
  const r = await db.run('INSERT INTO users (username, email, password) VALUES (?, ?, ?)', [name, `${name}@finman-smoke.test`, 'x']);
  const token = jwt.sign({ id: r.id, tv: 0 }, config.jwtSecret, { expiresIn: '1h' });
  const call = (method, url, body) => {
    const q = ctx.request[method]('/api/family-space' + url).set('Authorization', `Bearer ${token}`);
    return body === undefined ? q : q.send(body);
  };
  return { id: r.id, token, call, vaultKey: C.newVaultKey() };
}
const wrapFor = (p, key) => C.wrap(p.vaultKey, key, C.wrapAad(p.id, 'family'));

async function createFamily(owner) {
  const key = C.randomBytes(32);
  const r = await owner.call('post', '/', { wrapped_key: await wrapFor(owner, key) });
  expect(r.status).toBe(201);
  return { key, id: r.body.space.id };
}
async function makeInvite(owner, key) {
  const id = invId(); const secret = C.randomBytes(32);
  const r = await owner.call('post', '/invites', { id, wrapped_key: await C.wrap(await C.kekFromInvite(secret), key, C.inviteAad(id)) });
  return { id, secret, status: r.status, body: r.body };
}
async function join(p, inv) {
  const look = await p.call('get', '/invites/' + inv.id);
  if (look.status !== 200) return look;
  const key = await C.unwrap(await C.kekFromInvite(inv.secret), look.body.wrapped_key, C.inviteAad(inv.id));
  const r = await p.call('post', '/join', { invite: inv.id, wrapped_key: await wrapFor(p, key) });
  r.familyKey = key;
  return r;
}

beforeAll(async () => {
  ctx = await makeApp();
  db = require('../db/database');
  config = require('../config/config');
}, 60000);
afterAll(() => ctx && ctx.cleanup && ctx.cleanup());

describe('family space', () => {
  test('two people: create, invite by link, join, read each other; the server stores only ciphertext', async () => {
    const [ann, bob, eve] = [await person('ann1'), await person('bob1'), await person('eve1')];
    const fam = await createFamily(ann);
    const inv = await makeInvite(ann, fam.key);
    expect(inv.status).toBe(201);

    const joined = await join(bob, inv);
    expect(joined.status).toBe(200);
    expect(b64(joined.familyKey)).toBe(b64(fam.key));
    expect(joined.body.members.map((m) => m.user_id).sort()).toEqual([ann.id, bob.id].sort());

    const doc = { v: 1, name: 'Ann', accounts: [{ id: 1, name: 'JOINT-CHEQUING-7781', balance: 100 }] };
    const put = await ann.call('put', '/doc', { version: 0, doc: b64(await C.sealFamilyDoc(fam.key, doc, fam.id, ann.id)) });
    expect(put.body.version).toBe(1);

    const got = await bob.call('get', '/docs');
    const mine = got.body.docs.find((d) => d.user_id === ann.id);
    expect(await C.openFamilyDoc(joined.familyKey, Buffer.from(mine.doc, 'base64'), fam.id, ann.id)).toEqual(doc);
    // a document cannot be passed off as somebody else's
    await expect(C.openFamilyDoc(joined.familyKey, Buffer.from(mine.doc, 'base64'), fam.id, bob.id)).rejects.toThrow();

    // nothing readable at rest, no way to the key from what the server holds
    const rows = JSON.stringify(await db.query('SELECT hex(doc) AS doc, wrapped_key FROM family_space_members')) + JSON.stringify(await db.query('SELECT * FROM family_space_invites'));
    expect(rows).not.toContain(Buffer.from('JOINT-CHEQUING').toString('hex').toUpperCase());
    expect(rows).not.toContain(b64(fam.key));
    expect(rows).not.toContain(b64(inv.secret));

    // a stranger sees nothing
    expect((await eve.call('get', '/docs')).status).toBe(404);
    expect((await eve.call('get', '/')).body.space).toBeNull();
    expect((await ctx.request.get('/api/family-space')).status).toBe(401);
  });

  test('an invite works once, can be cancelled and expires', async () => {
    const [ann, bob, eve] = [await person('ann2'), await person('bob2'), await person('eve2')];
    const fam = await createFamily(ann);
    const once = await makeInvite(ann, fam.key);
    expect((await join(bob, once)).status).toBe(200);
    expect((await join(eve, once)).status).toBe(404);

    const cancelled = await makeInvite(ann, fam.key);
    expect((await ann.call('delete', '/invites/' + cancelled.id)).status).toBe(200);
    expect((await join(eve, cancelled)).body.code).toBe('INVITE_GONE');

    const old = await makeInvite(ann, fam.key);
    await db.run(`UPDATE family_space_invites SET expires_at = datetime('now', '-1 minute') WHERE id = ?`, [old.id]);
    expect((await join(eve, old)).status).toBe(404);
    // only the owner invites
    expect((await makeInvite(bob, fam.key)).status).toBe(403);
  });

  test('up to five members, one family per person', async () => {
    const owner = await person('own3');
    const fam = await createFamily(owner);
    const spare = await makeInvite(owner, fam.key);
    for (let i = 0; i < 4; i++) expect((await join(await person('m3' + i), await makeInvite(owner, fam.key))).status).toBe(200);
    expect((await join(await person('m3x'), spare)).body.code).toBe('FAMILY_FULL');
    expect((await makeInvite(owner, fam.key)).body.code).toBe('FAMILY_FULL');
    expect((await owner.call('post', '/', { wrapped_key: await wrapFor(owner, fam.key) })).body.code).toBe('ALREADY_IN_FAMILY');
  });

  test('a removed member loses access and old links die; plaintext and stale versions are refused', async () => {
    const [ann, bob] = [await person('ann4'), await person('bob4')];
    const fam = await createFamily(ann);
    await join(bob, await makeInvite(ann, fam.key));
    const open = await makeInvite(ann, fam.key);
    expect((await bob.call('delete', '/members/' + ann.id)).status).toBe(403);
    expect((await ann.call('delete', '/members/' + bob.id)).status).toBe(200);
    expect((await bob.call('get', '/docs')).status).toBe(404);
    expect((await join(bob, open)).status).toBe(404);

    expect((await ann.call('put', '/doc', { version: 0, doc: b64(JSON.stringify({ accounts: 'plain text plain text plain text' })) })).body.code).toBe('NOT_ENCRYPTED');
    const doc = b64(await C.sealFamilyDoc(fam.key, { v: 1 }, fam.id, ann.id));
    expect((await ann.call('put', '/doc', { version: 0, doc })).status).toBe(200);
    expect((await ann.call('put', '/doc', { version: 0, doc })).body.code).toBe('VERSION_CONFLICT');
  });

  test('shared costs of a person who left stay sealed, survive a return, go with a deleted account', async () => {
    const { deleteUserData } = require('../services/accountDeletion');
    const [ann, bob, cat] = [await person('ann6'), await person('bob6'), await person('cat6')];
    const fam = await createFamily(ann);
    for (const p of [bob, cat]) await join(p, await makeInvite(ann, fam.key));
    const ledger = async (u, n) => b64(await C.sealFamilyDoc(fam.key, { v: 1, name: 'x', expenses: [{ cents: n }], settlements: [] }, fam.id, u.id));
    expect((await bob.call('post', '/leave', { ledger: b64('plain text plain text plain text plain text') })).body.code).toBe('NOT_ENCRYPTED');
    expect((await bob.call('get', '/')).body.space).toBeTruthy();
    expect((await bob.call('post', '/leave', { ledger: await ledger(bob, 100) })).status).toBe(200);
    expect((await ann.call('delete', '/members/' + cat.id, { ledger: await ledger(cat, 200) })).status).toBe(200);
    let r = (await ann.call('get', '/docs')).body;
    expect(r.docs.map((x) => x.user_id)).toEqual([ann.id]);
    expect(r.former.map((x) => x.user_id).sort()).toEqual([bob.id, cat.id].sort());
    const opened = await C.openFamilyDoc(fam.key, C.unb64(r.former.find((x) => x.user_id === bob.id).doc), fam.id, bob.id);
    expect(opened.expenses[0].cents).toBe(100);
    // back again, then out again: one document per person
    await join(bob, await makeInvite(ann, fam.key));
    expect((await bob.call('post', '/leave', { ledger: await ledger(bob, 300) })).status).toBe(200);
    expect((await ann.call('get', '/docs')).body.former).toHaveLength(2);
    await deleteUserData(cat.id);
    r = (await ann.call('get', '/docs')).body;
    expect(r.former.map((x) => x.user_id)).toEqual([bob.id]);
    expect((await ann.call('post', '/leave')).status).toBe(200);
    expect((await db.get('SELECT COUNT(*) AS n FROM family_space_former')).n).toBe(0);
  });

  test('the owner leaving or deleting the account hands the family over; the last one out closes it', async () => {
    const { deleteUserData } = require('../services/accountDeletion');
    const [ann, bob, cat] = [await person('ann5'), await person('bob5'), await person('cat5')];
    const fam = await createFamily(ann);
    await join(bob, await makeInvite(ann, fam.key));
    await join(cat, await makeInvite(ann, fam.key));
    await deleteUserData(ann.id);
    const s = await bob.call('get', '/');
    expect(s.body.space.is_owner).toBe(true);
    expect(s.body.members).toHaveLength(2);
    expect((await bob.call('post', '/leave')).status).toBe(200);
    expect((await cat.call('get', '/')).body.space.is_owner).toBe(true);
    expect((await cat.call('post', '/leave')).status).toBe(200);
    expect(await db.get('SELECT 1 AS x FROM family_spaces WHERE id = ?', [fam.id])).toBeFalsy();
  });

  // What the owner's browser does (public/js/family.js newKeyIfDue).
  const sealed = async (key, famId, uid, name) => b64(await C.sealFamilyDoc(key, { v: 1, name, expenses: [], settlements: [] }, famId, uid));
  async function rotation(owner, fam, others, epoch) {
    const key = C.randomBytes(32);
    const docs = (await owner.call('get', '/docs')).body;
    const members = [];
    for (const d of docs.docs) {
      const o = others.find((x) => x.id === d.user_id);
      const doc = d.doc && b64(await C.sealFamilyDoc(key, await C.openFamilyDoc(fam.key, C.unb64(d.doc), fam.id, d.user_id), fam.id, d.user_id));
      members.push({ user_id: d.user_id, version: d.version, doc, key_box: o ? await C.sealFamilyKey(await C.familyPub(o.pair), key, C.boxAad(fam.id, o.id, epoch + 1)) : undefined });
    }
    const former = [];
    for (const d of docs.former) former.push({ user_id: d.user_id, doc: b64(await C.sealFamilyDoc(key, await C.openFamilyDoc(fam.key, C.unb64(d.doc), fam.id, d.user_id), fam.id, d.user_id)) });
    return { key, body: { epoch, wrapped_key: await wrapFor(owner, key), members, former } };
  }

  test('after a removal the family gets a new key: the old one opens nothing, the others go on', async () => {
    const [ann, bob, cat] = [await person('ann9'), await person('bob9'), await person('cat9')];
    const fam = await createFamily(ann);
    for (const p of [bob, cat]) expect((await join(p, await makeInvite(ann, fam.key))).status).toBe(200);
    for (const p of [ann, bob, cat]) {
      p.pair = await C.newFamilyPair();
      expect((await p.call('put', '/key', { dh_key: await C.wrap(p.vaultKey, p.pair, C.wrapAad(p.id, 'family-dh')) })).status).toBe(200);
      expect((await p.call('put', '/doc', { version: 0, doc: await sealed(fam.key, fam.id, p.id, p.id + '') })).status).toBe(200);
    }
    // a second device does not replace the pair
    expect((await bob.call('put', '/key', { dh_key: await C.wrap(bob.vaultKey, await C.newFamilyPair(), C.wrapAad(bob.id, 'family-dh')) })).body.code).toBe('KEY_EXISTS');
    expect((await ann.call('get', '/')).body.space).toMatchObject({ key_epoch: 0, key_stale: false });

    const open = await makeInvite(ann, fam.key);
    expect((await ann.call('delete', '/members/' + cat.id, { epoch: 0, ledger: await sealed(fam.key, fam.id, cat.id, 'Cat') })).status).toBe(200);
    expect((await ann.call('get', '/')).body.space).toMatchObject({ key_epoch: 0, key_stale: true });

    const r = await rotation(ann, fam, [bob], 0);
    expect((await bob.call('post', '/rotate', r.body)).status).toBe(403); // the owner only
    expect((await cat.call('post', '/rotate', r.body)).status).toBeGreaterThanOrEqual(400);
    expect((await ann.call('post', '/rotate', { ...r.body, members: r.body.members.slice(0, 1) })).body.code).toBe('VERSION_CONFLICT');
    expect((await ann.call('post', '/rotate', { ...r.body, former: [] })).body.code).toBe('VERSION_CONFLICT');
    expect((await ann.call('post', '/rotate', { ...r.body, members: r.body.members.map((m) => ({ ...m, key_box: undefined })) })).body.code).toBe('BAD_KEY');
    // Bob saved meanwhile: nothing is taken, his change is not lost
    expect((await bob.call('put', '/doc', { version: 1, epoch: 0, doc: await sealed(fam.key, fam.id, bob.id, 'Bob') })).status).toBe(200);
    expect((await ann.call('post', '/rotate', r.body)).body.code).toBe('VERSION_CONFLICT');

    const again = await rotation(ann, fam, [bob], 0);
    const done = await ann.call('post', '/rotate', again.body);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ space: { key_epoch: 1, key_stale: false }, invites: [] });
    expect((await ann.call('post', '/rotate', again.body)).body.code).toBe('KEY_CHANGED');

    // Bob opens the box with his own pair and reads everybody; the old key opens nothing
    const me = (await bob.call('get', '/')).body;
    const pair = await C.unwrap(bob.vaultKey, me.dh_key, C.wrapAad(bob.id, 'family-dh'));
    await expect(C.openFamilyKey(pair, me.key_box, C.boxAad(fam.id, bob.id, 2))).rejects.toThrow();
    await expect(C.openFamilyKey(cat.pair, me.key_box, C.boxAad(fam.id, bob.id, 1))).rejects.toThrow();
    const key = await C.openFamilyKey(pair, me.key_box, C.boxAad(fam.id, bob.id, 1));
    expect(b64(key)).toBe(b64(again.key));
    const docs = (await bob.call('get', '/docs')).body;
    expect(docs.epoch).toBe(1);
    const all = docs.docs.concat(docs.former);
    expect(all).toHaveLength(3);
    for (const d of all) {
      expect((await C.openFamilyDoc(key, C.unb64(d.doc), fam.id, d.user_id)).v).toBe(1);
      await expect(C.openFamilyDoc(fam.key, C.unb64(d.doc), fam.id, d.user_id)).rejects.toThrow();
    }
    expect((await bob.call('put', '/key', { epoch: 1, wrapped_key: await wrapFor(bob, key) })).status).toBe(200);
    expect((await bob.call('get', '/')).body.key_box).toBe(null);

    // A tab that slept through it cannot write or invite with the old key, and the old link is dead
    const v = docs.docs.find((d) => d.user_id === bob.id).version;
    expect((await bob.call('put', '/doc', { version: v, epoch: 0, doc: await sealed(fam.key, fam.id, bob.id, 'old') })).body.code).toBe('KEY_CHANGED');
    expect((await makeInvite(ann, fam.key)).body.code).toBe('KEY_CHANGED');
    expect((await bob.call('post', '/leave', { ledger: await sealed(fam.key, fam.id, bob.id, 'old') })).body.code).toBe('KEY_CHANGED');
    expect((await cat.call('get', '/invites/' + open.id)).status).toBeGreaterThanOrEqual(400);
    expect((await bob.call('put', '/doc', { version: v, epoch: 1, doc: await sealed(key, fam.id, bob.id, 'new') })).status).toBe(200);
  });
});
