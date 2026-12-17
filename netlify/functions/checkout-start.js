/**
 * checkout-start.js, abandoned-checkout reminders.
 *
 * Why this exists: Stripe's own cart recovery (consent_collection.promotions) is
 * refused on our account ("not available in your country"), so Stripe never hands
 * us the email of a buyer who walks away. checkout-capture.js asks for the delivery
 * email before redirecting to Stripe and posts it here.
 *
 * On each call we schedule the three reminders with Resend `scheduled_at` (+1h,
 * +24h, +48h). The Stripe webhook cancels any still-scheduled reminder for that
 * address the moment a purchase completes (cancelCartReminders in stripe-webhook.js),
 * so a buyer never gets nagged after paying.
 *
 * Idempotency-Key cart-{email}-{product}-{day}-{stage}: repeat clicks on the same
 * day schedule one sequence, not several (Resend keeps keys for 24h).
 *
 * Required env: RESEND_API_KEY (already set for subscribe/stripe-webhook).
 */

const crypto = require("crypto");

const FROM = "Hidden Epoch <noreply@hiddenepoch.com>";
const REPLY_TO = "foztunc97@gmail.com";
const AUDIENCE_ID = "3b01a591-ab63-4933-8603-58e80ad68b32";

// Every reminder subject, exported so the webhook cancels only these.
const STAGES = [
  { stage: 1, delayH: 1 },
  { stage: 2, delayH: 24 },
  { stage: 3, delayH: 48 },
];

// Keyed by the buy.stripe.com path code. Only these links trigger reminders.
const LINKS = {
  dRm14o8BJ7S2eTJ0eAeZ205: "forbidden_library",
  "00wfZi9FN5JUfXN6CYeZ206": "forbidden_library_24",
  "4gMdRa9FN2xIdPFe5qeZ207": "canon",
  "7sY5kE05d6NYcLBaTeeZ201": "case_files",
  "5kQdRa2dlc8i26XaTeeZ202": "maps",
  fZu00kcRZ6NYaDt4uQeZ20a: "maps", // Maps $9 with the optional Hidden Canon $9 order bump (2026-12-16)
  dRm5kEbNVdcm5j94uQeZ204: "watchers",
};

// Reminder copy + HTML live in email_templates.json (scripts/build_email_templates.py, one
// shared design in scripts/email_kit.py). Three per product, {{BUY_URL}} filled per recipient.
const TEMPLATES = require("./email_templates.json");
const PRODUCTS = TEMPLATES.cart;

// Signed one-click unsubscribe, same derivation as subscribe.js and scripts/email_kit.py unsub_token.
function unsubUrl(email, apiKey) {
  const key = crypto.createHash("sha256").update(`unsub:${apiKey}`).digest();
  const t = crypto.createHmac("sha256", key).update(email).digest("hex").slice(0, 32);
  return `https://hiddenepoch.com/.netlify/functions/unsubscribe?e=${encodeURIComponent(email)}&t=${t}`;
}

// True when this address opted out (list contact with unsubscribed=true): schedule nothing.
async function optedOut(apiKey, email) {
  try {
    const r = await fetch(`https://api.resend.com/audiences/${AUDIENCE_ID}/contacts/${encodeURIComponent(email)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    return r.ok && (await r.json()).unsubscribed === true;
  } catch {
    return false;
  }
}

function buyUrl(code, email, stage) {
  const u = new URL(`https://buy.stripe.com/${code}`);
  u.searchParams.set("prefilled_email", email);
  u.searchParams.set("client_reference_id", `cart_r${stage}`);
  return u.toString();
}

async function schedule(apiKey, email, productKey, code) {
  const product = PRODUCTS[productKey];
  const day = new Date().toISOString().slice(0, 10);
  // The $24 and $27 Library links are one product: one reminder set per person per day, not two.
  const family = productKey.replace(/_24$/, "");
  const idBase = crypto.createHash("sha256").update(`${email}|${family}|${day}`).digest("hex").slice(0, 32);
  const now = Date.now();
  const unsub = unsubUrl(email, apiKey);
  const results = [];
  for (const { stage, delayH } of STAGES) {
    const e = product[stage - 1];
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `cart-${idBase}-${stage}`,
      },
      body: JSON.stringify({
        from: FROM,
        to: [email],
        reply_to: REPLY_TO,
        subject: e.subject,
        html: e.html.split("{{BUY_URL}}").join(buyUrl(code, email, stage)).split("{{UNSUBSCRIBE_URL}}").join(unsub),
        headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        scheduled_at: new Date(now + delayH * 3600e3).toISOString(),
        tags: [{ name: "flow", value: "cart_reminder" }, { name: "product", value: productKey }],
      }),
    });
    results.push(r.status);
    if (!r.ok) console.error(`cart reminder ${stage} for ${productKey} failed ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  return results;
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method Not Allowed" };
  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return { statusCode: 400, body: "Invalid JSON" };
  }
  if (body.website) return { statusCode: 200, body: "ok" }; // honeypot
  const email = String(body.email || "").trim().toLowerCase();
  const code = String(body.link || "").split("buy.stripe.com/")[1]?.split(/[?#]/)[0] || "";
  const productKey = LINKS[code];
  if (!EMAIL_RE.test(email) || !productKey) return { statusCode: 400, body: "Bad request" };
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { statusCode: 500, body: "Server misconfigured" };
  if (await optedOut(apiKey, email)) return { statusCode: 200, body: "ok" };
  const statuses = await schedule(apiKey, email, productKey, code);
  console.log(`checkout-start ${productKey} scheduled ${statuses.join(",")}`);
  return { statusCode: 200, body: "ok" };
};

// Exposed for local preview rendering.
exports._internal = { PRODUCTS, LINKS, buyUrl };
