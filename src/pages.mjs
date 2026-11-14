// HTML pages served by the gateway itself (the approval page here; the phone page and image of the chat screen are added in step 4).
// Rules for every page: no script at all, every typed value escaped, a strict content policy, nothing cached, no referrer, no framing.
// A page never contains an API key. The one page that takes a key (the approval page) takes it by POST in the person's own browser and never echoes it.

export const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

const CSS = "body{font:17px/1.5 system-ui,sans-serif;margin:0;background:#f6f7f9;color:#14181f}main{max-width:34rem;margin:0 auto;padding:1.2rem 16px 3rem}h1{font-size:1.3rem;margin:.2rem 0 .8rem}.box{background:#fff;border:1px solid #cfd5df;border-radius:10px;padding:.9rem 1rem;margin:.9rem 0}.warn{background:#fff7e0;border-color:#e3c774}.ok{background:#e9f7ee;border-color:#8fcfa5}.bad{background:#fdeceb;border-color:#e39a95}label{display:block;font-weight:600;margin:.8rem 0 .3rem}input[type=password]{width:100%;box-sizing:border-box;font:inherit;padding:.7rem;border:1px solid #8a93a3;border-radius:8px}button{font:inherit;font-weight:600;padding:.8rem 1.1rem;margin:.8rem .6rem 0 0;border-radius:8px;border:1px solid #14181f;background:#14181f;color:#fff}button.alt{background:#fff;color:#14181f}small{color:#4a5360}@media (prefers-color-scheme:dark){body{background:#12151a;color:#e9ecf1}.box{background:#1b2028;border-color:#3a4252}.warn{background:#2c2614}.ok{background:#14281c}.bad{background:#2d1a19}input[type=password]{background:#12151a;color:inherit}button{background:#e9ecf1;color:#12151a;border-color:#e9ecf1}button.alt{background:#1b2028;color:#e9ecf1}small{color:#a9b2c0}}";

export function htmlPage({ title, body, status = 200 }) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: PAGE_HEADERS });
}

/** The page a person opens to approve (or refuse) one step that an AI asked for. `words` is built by the gateway from fixed words and checked values only. */
export function approvalPage({ words, state, message = null, assistant }) {
  const head = `<h1>Corporate Games: approve a step</h1><p>An AI assistant${assistant ? ` (${esc(assistant)})` : ""} asked for the step below. <strong>Only you can approve it</strong>: the AI cannot press this button for you.</p>`;
  const what = `<div class="box"><strong>What will happen</strong><p>${esc(words)}</p></div>`;
  const note = message ? `<div class="box ${state === "pending" ? "warn" : state === "done" ? "ok" : "bad"}">${esc(message)}</div>` : "";
  if (state !== "pending") return `${head}${what}${note}<p><small>You can close this page. Tell the AI assistant to carry on, or to check the game.</small></p>`;
  return `${head}${what}${note}
<form method="post" autocomplete="off">
<label for="k">Your own organizer key (it starts with ctk_)</label>
<input id="k" name="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="text" maxlength="60">
<small>Enter the key from your own console, here and nowhere else. <strong>Never give this key to the AI.</strong> The page does not keep it.</small>
<div><button type="submit" name="decision" value="approve">Approve</button><button class="alt" type="submit" name="decision" value="decline">Do not approve</button></div>
</form>
<p><small>This request lasts 10 minutes. Check that the address in your browser is the address your AI assistant gave you from the Corporate Games site. If anything on this page looks wrong, press Do not approve.</small></p>`;
}
