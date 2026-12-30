# Privacy policy: paragraph to publish together with the AI consent release

Page: finman.money/privacy/, section «1. AI features» (repo finman-money-site, privacy/index.html).
Publish in the same release as the app, not before: it describes the new screen.

Replace the sentence «The AI features switch on when you open the AI page or use one of them.» with:

> AI features are off until you turn them on. Opening the AI page does not turn them on: it shows
> which provider receives your data and what is sent, with a button to turn them on. You can turn them
> off at any time in Settings or on the AI page. If AI features were switched on for you earlier by
> opening the AI page, the home screen shows you the same explanation once, and nothing is sent until
> you answer.

Keep the sentences that follow it. The last sentence of the section («If you never open the AI page or
use any AI feature…») becomes: «Until you turn AI features on, or agree to have a statement or receipt
read, none of your data is sent to any of these providers.»

Note: the current web app does not request the weekly or monthly AI summaries from the home screen
(public/js/dashboard.js is not mounted), so the policy states no schedule. If that block is brought
back, the consent screen and the policy must first get the schedule: weekly at most once every 6 hours
(and on a new day), current month at most once every 24 hours, plus its Refresh button.
