# Carpool Together

A separate, invitation-only friends test for Carpool. This small Worker uses a shared D1 database. It does not connect to the Django service, accounts or trip history. Use fictional rides only. There is no verification of drivers, money movement, emergency handling or dispatch.

## Try it with two phones

1. Sign in with ChatGPT on the first phone, choose a nickname and create a group. Keep the sample ride selected.
2. Choose **Invite friends**. Have a friend scan the QR code using their phone camera, then open the link it shows. You can also copy or share the link privately. A regular group URL only works for existing members.
3. Sign in on the second phone with a different account, join and book one seat. Watch the seat count on the first phone. Try cancelling, booking again and using ride chat.
4. To close the test, the host chooses **Close group**. This deletes all its data from the active database.

## Privacy and scope

The public landing page does not retrieve group data. Only an authenticated visitor with an active invitation can join. Anyone receiving a forwarded invitation can join too. The host can choose **Replace QR code and link**. This invalidates previous links, screenshots and printed copies while preserving existing memberships. The host’s browser renders the code locally. No invite is sent to an external QR service. A second phone using the same account shares its seat and memberships. A nickname is self-chosen, not proof of identity.

The trusted hosting gateway supplies both authentication headers. Never deploy the Worker to a public origin where clients can supply these headers directly. Only the hashed site-specific identifier is stored for account matching. Other members see nicknames. The driver and current passengers see the passenger list. Chat messages are visible only to participants present when sent who still have access. Only the latest 40 messages per ride are kept.

Groups become inaccessible after seven days. Expired rows are purged in batches when fresh groups are created. A group has up to 30 members and 60 trips. An account can host up to eight active groups. There is a 500-group global test limit. Writes check a revision inside a conditional SQL update, then retry on conflict. Clients poll every eight seconds while the group is visible. This deliberately bounded approach is for small groups.

## Development

Use Node.js 24 with built-in SQLite. Run `node --test tests/*.test.mjs` here. No package installation is needed. Tests exercise the Worker and UI with simulated gateway identities against temporary in-memory SQLite. The preview server listens only on loopback and has no external login provider.

The deployed entry is `worker/index.js`, with client code, illustration and licensed DM Sans embedded. The QR encoder is adapted from the vendored QRCode library in qrcode-terminal 0.12.0. Its notices and licenses are included in the delivered client script. The font license is served at `/font-license.txt`. Deploy through the hosting gateway with D1 bound as `DB` and the ordered migrations from `drizzle/`. The hosting project manifest belongs in `.openai/hosting.json` with your own project ID and `"d1": "DB"`. Run `bash scripts/build.sh` and `node scripts/validate-artifact.mjs` after configuring it. Never commit credentials.

