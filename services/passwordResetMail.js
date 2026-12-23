// services/passwordResetMail.js — the two «Forgot password?» letters, in every language of the app.
// Same layout as the confirmation letter (services/emailVerify.js buildLetter).
'use strict';

const LETTERS = {
  en: {
    subject: 'Choose a new Finman password',
    lead: 'Someone asked to reset the password of your Finman account. If it was you, choose a new one here:',
    vault: 'Your records are encrypted with your current password. After the change you will open them with your recovery key (FM1-…), or on a device where you have already used Finman.',
    button: 'Choose a new password',
    foot: 'The link works once, for one hour. If you did not ask for this, ignore this letter: your password stays the same.',
    socialSubject: 'How to sign in to Finman',
    social: 'Someone asked to reset the password of your Finman account. This account signs in with {provider}, so it has no Finman password. Open Finman and press “Continue with {provider}”.',
    socialButton: 'Open Finman',
    socialFoot: 'If you did not ask for this, ignore this letter: nothing has changed.',
  },
  uk: {
    subject: 'Новий пароль для Finman',
    lead: 'Хтось попросив скинути пароль вашого акаунта Finman. Якщо це ви, задайте новий тут:',
    vault: 'Ваші записи зашифровані поточним паролем. Після зміни ви відкриєте їх ключем відновлення (FM1-…) або на пристрої, де вже користувалися Finman.',
    button: 'Задати новий пароль',
    foot: 'Посилання діє один раз протягом години. Якщо ви цього не просили, не зважайте на цей лист: пароль залишиться тим самим.',
    socialSubject: 'Як увійти у Finman',
    social: 'Хтось попросив скинути пароль вашого акаунта Finman. У цей акаунт входять через {provider}, тож пароля Finman у нього немає. Відкрийте Finman і увійдіть через {provider}.',
    socialButton: 'Відкрити Finman',
    socialFoot: 'Якщо ви цього не просили, не зважайте на цей лист: нічого не змінилося.',
  },
  ru: {
    subject: 'Новый пароль для Finman',
    lead: 'Кто-то попросил сбросить пароль вашего аккаунта Finman. Если это вы, задайте новый здесь:',
    vault: 'Ваши записи зашифрованы текущим паролем. После смены вы откроете их ключом восстановления (FM1-…) или на устройстве, где уже пользовались Finman.',
    button: 'Задать новый пароль',
    foot: 'Ссылка работает один раз в течение часа. Если вы этого не просили, не обращайте внимания на письмо: пароль останется прежним.',
    socialSubject: 'Как войти в Finman',
    social: 'Кто-то попросил сбросить пароль вашего аккаунта Finman. В этот аккаунт входят через {provider}, поэтому пароля Finman у него нет. Откройте Finman и войдите через {provider}.',
    socialButton: 'Открыть Finman',
    socialFoot: 'Если вы этого не просили, не обращайте внимания на письмо: ничего не изменилось.',
  },
};

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function render({ lang, subject, paragraphs, button, link, foot }) {
  const text = [...paragraphs, link, foot, 'Finman · app.finman.money'].join('\n\n');
  const href = escapeHtml(link);
  const rows = paragraphs.map((p, i) =>
    `<tr><td style="padding:${i ? 14 : 8}px 28px 0;font-size:15px;line-height:1.55;color:#4A5262">${escapeHtml(p)}</td></tr>`).join('\n');
  const html = `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px 12px;background:#F1F4F9;font-family:Rubik,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#10131A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:24px">
<tr><td style="padding:28px 28px 8px;font-size:20px;font-weight:600;letter-spacing:-0.02em"><span style="display:inline-block;width:14px;height:14px;border-radius:5px;background:#2B50F0;margin-right:8px;vertical-align:-1px"></span>Finman</td></tr>
${rows}
<tr><td style="padding:22px 28px"><a href="${href}" style="display:inline-block;background:#2B50F0;color:#FFFFFF;text-decoration:none;padding:12px 22px;border-radius:999px;font-size:15px;font-weight:600">${escapeHtml(button)}</a></td></tr>
<tr><td style="padding:0 28px 26px;font-size:12px;line-height:1.5;color:#4A5262">${escapeHtml(foot)}<br><span style="word-break:break-all">${href}</span></td></tr>
</table></body></html>`;
  return { subject, text, html };
}

function resetLetter(lang, { link, hasVault }) {
  const L = LETTERS[lang];
  return render({ lang, subject: L.subject, paragraphs: hasVault ? [L.lead, L.vault] : [L.lead], button: L.button, link, foot: L.foot });
}

function socialLetter(lang, { link, provider }) {
  const L = LETTERS[lang];
  return render({ lang, subject: L.socialSubject, paragraphs: [L.social.replace(/\{provider\}/g, provider)], button: L.socialButton, link, foot: L.socialFoot });
}

module.exports = { LANGS: Object.keys(LETTERS), resetLetter, socialLetter };
