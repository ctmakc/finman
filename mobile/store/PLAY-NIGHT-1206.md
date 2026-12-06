# Play Console, night of 06.12 (after 23:00 Toronto, owner's Chrome via browser-harness)

There is no Play Developer API access: every service key on the station gets 403
("Google Play Android Developer API has not been used in project …", and the key cannot
enable it). Both steps below go through the owner's Chrome.

App: developer 5658655088701382437, app 4975807384764172131, package money.finman.app.

## 1. Internal testing: upload 1.1.1 (versionCode 3), R8 build

- AAB: `/data/projects/finman-store-builds/finman-1.1.1-vc3-r8-1206.aab`
  (sha256 7db7c0817725490d2b4cb8b808694b2e3ddabb731a864d886f24fa002206f685,
  upload key CN=Finman, O=Innova Consult Ltd., C=CA; R8 mapping is inside the bundle).
- Built from branch `feat/android-r8-1206` (minify + shrinkResources, keep rules in
  `android/app/proguard-rules.pro`). Tested 06.12 on redroid 14 through bundletool
  (`build-apks --connected-device`): sign-in, home, transactions list, new transaction with a
  receipt photo (picker → read → saved with the encrypted photo → reopened → deleted),
  PDF statement import (system file picker → read → balance proven), Back button through the
  App plugin. No crash. Screens: `/data/projects/finman-store-builds/proof-1206/`.
- Console: Testing → Internal testing → Create new release → upload the AAB → release name
  `1.1.1 (3)` → notes "Smaller app (code shrinking), same features." → Save → Review → Start
  rollout. The vc3 AAB from 05.12 (`finman-1.1.1-vc3.aab`) was never uploaded; use the -r8-1206 file.

## 2. Data safety: add "Files and docs"

Why: since 20.11 the app imports PDF bank statements (and photos of statements); the form
from 12.11 does not list them. Google's definitions (support answer 10787469):
"Files and docs" = "A user's files or documents, or information about their files or
documents such as file names". Transfers to a service provider (our server, Google Gemini
reading the file on our instructions) are not "sharing". End-to-end encrypted data is out
of scope, but the statement file itself is read in clear on the server, so it is collected.

Answers to add (everything else in the form stays as submitted):

| Field | Answer |
|---|---|
| Data types → Files and docs → Files and docs | Selected |
| Collected / Shared | Collected: yes. Shared: no |
| Processed ephemerally? | No (conservative, same as every other type in this form) |
| Required or optional | Optional: users can choose whether it is collected |
| Why collected | App functionality |

Photos (receipt scans) is already declared (12.11): leave it as is.

Then Save → Publishing overview → "Send changes for review" (real click by coordinates;
a JS click does not open the dialog). Screenshot the Data safety page with the new row and
the Publishing overview status into `/data/projects/finman-store-builds/proof-1206/`.
