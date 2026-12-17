// unsubscribe.js: signed one-click unsubscribe for the welcome + drip emails.
//
// GET  (the link in the footer)               -> unsubscribe, show a confirmation page
// POST (List-Unsubscribe-Post from the client) -> unsubscribe, 200
// The token is HMAC(sha256("unsub:" + RESEND_API_KEY), email), same as scripts/email_kit.py,
// so nobody can unsubscribe someone else by editing the address in the URL.
// Marks the contact unsubscribed in the Resend audience; drip_runner.py and every broadcast skip it.
const crypto = require("crypto");

const AUDIENCE_ID = "3b01a591-ab63-4933-8603-58e80ad68b32";

function token(email, apiKey) {
  const key = crypto.createHash("sha256").update(`unsub:${apiKey}`).digest();
  return crypto.createHmac("sha256", key).update(email).digest("hex").slice(0, 32);
}

function page(title, line) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>${title}</title></head>
<body style="margin:0;background:#0b0906;font-family:Georgia,serif;color:#e6dfcf;">
<div style="max-width:520px;margin:0 auto;padding:80px 28px;text-align:center;">
<div style="font-weight:bold;letter-spacing:0.3em;color:#d4af37;font-size:18px;margin-bottom:40px;">HIDDEN EPOCH</div>
<h1 style="font-weight:normal;font-size:28px;color:#f6f0e1;margin:0 0 18px;">${title}</h1>
<p style="font-size:18px;line-height:1.6;margin:0 0 30px;">${line}</p>
<a href="https://hiddenepoch.com" style="color:#d4af37;">hiddenepoch.com</a></div></body></html>`;
}

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  const email = String(q.e || "").trim().toLowerCase();
  const t = String(q.t || "");
  const apiKey = process.env.RESEND_API_KEY;
  const html = { "Content-Type": "text/html; charset=utf-8" };
  if (!apiKey) return { statusCode: 500, body: "Server misconfigured" };

  const expected = token(email, apiKey);
  const valid = email && t.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(t), Buffer.from(expected));
  if (!valid) {
    return { statusCode: 400, headers: html, body: page("That link did not work.", "Reply to any of our emails with the word unsubscribe and we will remove you by hand.") };
  }

  const r = await fetch(`https://api.resend.com/audiences/${AUDIENCE_ID}/contacts/${encodeURIComponent(email)}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ unsubscribed: true }),
  });
  if (!r.ok && r.status !== 404) {
    console.error(`unsubscribe ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return { statusCode: 502, headers: html, body: page("Something went wrong.", "Try the link again in a minute, or reply to any of our emails with the word unsubscribe.") };
  }
  if (r.status === 404) {
    // Not on the list (a cart-reminder recipient): record the opt-out so checkout-start.js stops scheduling for them.
    await fetch(`https://api.resend.com/audiences/${AUDIENCE_ID}/contacts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email, unsubscribed: true }),
    }).catch(() => {});
  }
  console.log(`unsubscribed ${email}`);
  if (event.httpMethod === "POST") return { statusCode: 200, body: "ok" };
  return { statusCode: 200, headers: html, body: page("You're unsubscribed.", "You will not get any more emails from Hidden Epoch. The archive stays open whenever you want it.") };
};
