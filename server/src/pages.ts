import type { ConsentDescription } from '@cloudflare/workers-oauth-provider';

export const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="he" dir="rtl">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; max-width: 30rem; margin: 3rem auto; padding: 0 1.25rem; line-height: 1.6; color: #1d1d1f; }
  h1 { font-size: 1.35rem; }
  .muted { color: #6e6e73; font-size: .95rem; }
  .warn { background: #fff4e5; padding: .75rem 1rem; border-radius: .5rem; }
  button { font: inherit; padding: .6rem 1.2rem; border-radius: .5rem; border: 1px solid #c7c7cc; background: #fff; cursor: pointer; }
  button.primary { background: #1d1d1f; color: #fff; border-color: #1d1d1f; }
  .actions { display: flex; gap: .75rem; margin-top: 1.5rem; }
</style>
<body>
${body}
</body>
</html>`;
}

export function consentPage(details: ConsentDescription, handle: string): string {
  const name = escape(details.clientName);
  const origin = details.clientDomain
    ? `<p class="muted">האפליקציה שמבקשת: <strong dir="ltr">${escape(details.clientDomain)}</strong>.</p>`
    : '<p class="muted">האפליקציה רשמה את עצמה, והשם שלה לא מאומת.</p>';
  const loopback = details.redirectIsLoopback
    ? '<p class="warn">הגישה תישלח לאפליקציה במחשב שלך. המשיכו רק אם התחלתם עכשיו להתחבר ממנה.</p>'
    : '';
  return page(
    'התחברות לשרת המותג',
    `<h1>לתת ל-${name} גישה לחומרי המותג שלך?</h1>
${origin}
<p>הגישה תישלח אל <strong dir="ltr">${escape(details.redirectHost)}</strong>. אחרי האישור תתבקשו להתחבר עם חשבון הגוגל שהוזמן לעסק.</p>
${loopback}
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <div class="actions">
    <button class="primary" name="decision" value="approve">אישור והתחברות עם גוגל</button>
    <button name="decision" value="deny">ביטול</button>
  </div>
</form>`
  );
}

export function noAccessPage(email: string): string {
  return page(
    'אין גישה',
    `<h1>החשבון הזה לא הוזמן לשרת המותג</h1>
<p>התחברת בתור <strong dir="ltr">${escape(email)}</strong>. כדי לקבל גישה, בעל העסק צריך להזמין את הכתובת הזו.</p>
<p class="muted">אפשר לסגור את החלון.</p>`
  );
}

export function errorPage(message: string): string {
  return page('משהו השתבש', `<h1>משהו השתבש בהתחברות</h1><p>${escape(message)}</p><p class="muted">אפשר לסגור את החלון ולנסות שוב מ-Claude.</p>`);
}

export function homePage(): string {
  return page(
    'שרת המותג',
    `<h1>שרת המותג</h1><p>השרת הזה מחזיק את חומרי המותג והמשוב של כל עסק, ונגיש רק דרך Claude.</p>`
  );
}
