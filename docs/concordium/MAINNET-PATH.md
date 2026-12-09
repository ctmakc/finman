# Finman on Concordium: path to mainnet

Finman (finman.money) is a money manager for households and small businesses. AI assistants such as Claude or ChatGPT connect to a user's books through Finman's MCP server and can read accounts, add transactions and issue invoices. This document lists what already runs on Concordium testnet and the steps that take it to mainnet for real users.

## What runs on testnet today

1. **Hash-chained record of agent actions.** Every MCP tool call writes one row: tool name, outcome, time, a salted hash of the arguments and the hash of the previous row (`services/concordium/auditLog.js`). Editing, deleting or reordering any row breaks every hash after it, and `verify()` names the first broken row. The arguments themselves are never stored, not even in Finman's own database.
2. **Chain head anchored on Concordium.** `scripts/concordium/2-anchor.js` writes the latest chain hash with a `registerData` transaction and reads it back. Example: transaction `2c5bc324839581175d28f5af778b001dc5b0c318a705acf4637c44898429b264`, finalized on testnet, 506 energy. `verify()` also checks that every anchored hash is still present in the chain, so a full rewrite or a cut tail becomes visible too.
3. **Agent identity in the CIS-8004 registry.** The Finman agent is registered as token **#1649** in the testnet registry (contract 12802.0), status Active. Its card is published at a fixed URL and the registry stores the card's SHA-256. Concordium's own registry service (`https://agent-registry-mcp.concordium.com/mcp`) confirms it live: `verify_agent_card` fetches the card, recomputes the hash and returns `match: true`, and `check_account_badges` for the owner account returns `badge_valid: true` with every check passing (hash match, active status, owner, contracts, badge format).

The code is open on branch `feat/concordium-testnet-1202` of github.com/ctmakc/finman. The full test suite passed 1228 of 1228 tests on commit 11169f5. Everything above is switched off unless `CONCORDIUM_NETWORK=testnet`, so production Finman is unchanged.

## Steps to mainnet

**1. Real organisation identity.** On testnet the account holder identity comes from the test identity provider and contains made-up data, so today it proves nothing about a real person. On mainnet the agent owner account will be created under a real identity provider for INNOVA CONSULT LTD. (Ottawa, Canada), the company behind Finman. A judge or a user can then link agent #N to a verified legal entity.

**2. Register the agent on the mainnet registry.** The mainnet contracts are live (read from `contract_info` on the Concordium registry MCP, network mainnet): CIS-8004 agent registry `10082,0`, CIS-8 key registry `10081,0`, chain id `ccd:9dd9ca4d19e9393877d2c44b70f89acb`. Our card builder (`services/concordium/agentCard.js`) currently hard-codes the testnet chain id and contracts 12802/12801; switching is a configuration change plus a new registration transaction.

**3. Serve the card from our own domain.** The route `/.well-known/agent-card.json` already exists in `routes/oauth.js`. On mainnet the card moves from GitHub to `https://app.finman.money/.well-known/agent-card.json`, so the registry entry points at the service it describes.

**4. Keys out of files.** Testnet keys sit in a local file outside the repository. For mainnet the signing key for anchors and registry updates moves to a cloud KMS or HSM; the server only asks it to sign, and the key never appears on disk.

**5. Batched anchoring.** Today one chain head is anchored per run. On mainnet a job will build a Merkle tree over the chain heads of all users and anchor only the root, so cost does not grow with the number of users. Each user receives the Merkle proof for their head. Cost, from our real testnet transaction: 506 energy. Concordium prices energy in euros (1/50,000 EUR per energy on both testnet and mainnet today), so one anchor costs about EUR 0.0101, about 5.3 CCD at the current mainnet rate. Anchoring every 10 minutes is 144 transactions a day, about EUR 1.46 a day for all users together; hourly anchoring is about EUR 0.24 a day.

**6. Check the other side's badge.** Next step, not built yet: before Finman answers a third-party agent on `/mcp`, it calls `verify_agent_card` or `check_badge` and refuses agents without a valid, active badge.

**7. Pay per request.** Next step, not built yet: x402-style payment where an outside agent pays per request. The current card declares `x402Support: false`.

## Privacy

Only hashes go on chain: no amounts, names, account numbers or tool arguments. The database keeps the tool name, outcome, time and a salted argument hash. Deleting a Finman account also deletes its audit rows; the on-chain root alone reveals nothing about that user.
