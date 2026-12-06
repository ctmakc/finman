#!/usr/bin/env node
// scripts/feedback-done.js — the team marks a feedback message «implemented» (owner 05.12).
//
//   node scripts/feedback-done.js <id> --what "Transactions have a Note field" [--url https://app.finman.money/transactions]
//   node scripts/feedback-done.js show <id>
//   node scripts/feedback-done.js pending          done, sender not thanked yet
//
// On prod: ssh botferma "docker exec -w /app finman node scripts/feedback-done.js 9 --what '…' --url '…'"
// Prints JSON: the message, who sent it (#id email | guest), what was done.
'use strict';
const fd = require('../services/feedbackDone');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const [cmd, idArg] = process.argv.slice(2);
  let out;
  if (cmd === 'pending') out = await fd.pending();
  else if (cmd === 'show') out = await fd.load(idArg);
  else if (/^\d+$/.test(String(cmd || ''))) out = await fd.markDone(Number(cmd), { what: arg('--what'), url: arg('--url') });
  else {
    console.error('usage: feedback-done.js <id> --what "…" [--url https://…] | show <id> | pending');
    process.exit(64);
  }
  console.log(JSON.stringify(out, null, 1));
}

main().then(() => process.exit(0), (e) => {
  console.error(e.message);
  process.exit(e.status === 404 ? 4 : e.status === 400 ? 2 : 1);
});
