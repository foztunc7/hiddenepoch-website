/**
 * stripe-webhook.js, Stripe webhook handler for digital product fulfillment.
 *
 * Listens for `checkout.session.completed`. On a successful payment:
 *   1. Verifies the Stripe signature (rejects forged calls)
 *   2. Resolves the product from session.metadata.product, falling back to the
 *      Payment Link id (session.payment_link) via PAYMENT_LINKS
 *   3. Sends the product's download link via Resend, keyed on Idempotency-Key
 *      stripe-{event.id} so a retried/replayed event never double-sends
 *
 * Routing is by Payment Link id (and optional metadata `product=<key>`), never by
 * amount: amount routing breaks under discounts, tax, currency changes, or a
 * second product priced the same. An unresolvable product returns 500 (Stripe
 * retries, failure stays visible), logging the Stripe event id for manual work.
 *
 * Required env vars:
 *   STRIPE_WEBHOOK_SECRET, `whsec_...` from Stripe Dashboard → Webhooks → Signing secret
 *   RESEND_API_KEY, already set for the newsletter subscribe function
 *
 * Downloads live under /private/<product>/<obscure-dir>/ as Netlify static assets.
 * URL-sharing is the risk; upgrade to signed tokens later if abuse appears.
 */

const crypto = require("crypto");

// GA4 Measurement Protocol target. Same stream id attribution.js uses client-side.
const GA4_MEASUREMENT_ID = "G-GEBZWHLQSK";

// Purchase email HTML lives in email_templates.json, rendered by scripts/build_email_templates.py
// through the one shared design (scripts/email_kit.py). This file only routes and sends.
const TEMPLATES = require("./email_templates.json");

const PRODUCTS = {
  watchers: { headerTitle: "The Watchers Chart" },
  canon: { headerTitle: "The Hidden Canon" },
  case_files: { headerTitle: "The Classified Case Files" },
  maps: { headerTitle: "The Mystery Map Collection" },
  vault: { headerTitle: "The Vault" },
  forbidden_library: { headerTitle: "The Forbidden Library" },
};

/**
 * Maps a Stripe Payment Link id (session.payment_link) to a product key. This is
 * the primary discriminator: the id is native to the completed session, stable
 * per link, and immune to discounts, tax, currency, or two products at one price,
 * exactly like metadata but with nothing to forget on the link itself. Metadata
 * `product=<key>` is still honored first when present (see handler).
 *
 * Vault has no live link yet; add its plink_ id here when the $39 link exists.
 */
const PAYMENT_LINKS = {
  plink_1UYc7DISxUGM0xgZivLhdoR3: "watchers",
  plink_1TXoJ8ISxUGM0xgZ2bWsutS3: "canon",
  // $13.99 one-time Canon for the Lost Books broadcast (Fatih 2026-11-17). Same
  // Canon fulfillment; since Sat 2026-12-12 this $13.99 link IS the evergreen Canon price (the $27.99 link above is deactivated: it cost more than the $27 Library that contains it).
  plink_1UcsfMISxUGM0xgZGhbbVqP7: "canon",
  plink_1U2wgsISxUGM0xgZKrLreqch: "case_files",
  plink_1U2wkSISxUGM0xgZsmxZheA5: "maps",
  plink_1UAWWZISxUGM0xgZX7P1jK3t: "vault",
  plink_1UZQXAISxUGM0xgZAoUuwZt5: "forbidden_library",
  plink_1UZQXuISxUGM0xgZdmzlh2bU: "forbidden_library",
  // 2026-12-16 email audit. Maps $9 with the optional Canon $9 order bump (the only Maps link the site uses now),
  // and Canon at $9 (50/50 thank-you page test). Canon bump / Canon $9 both fulfil as "canon".
  plink_1UnTlWISxUGM0xgZTRoC9Po2: "maps",
  plink_1UnTknISxUGM0xgZrTsRKFI1: "canon",
};

// The Maps link that carries the optional Canon bump. Its pre-tax subtotal is $9 (Maps) or $18 (Maps + Canon),
// so the subtotal identifies the bump without a Stripe API key (tax never touches amount_subtotal).
const MAPS_BUMP_LINK = "plink_1UnTlWISxUGM0xgZTRoC9Po2";
const MAPS_BUMP_SUBTOTAL = 1800;

// New-reader bonus: a $9 order (Maps or Canon) within 48h of joining the list gets the Watchers Chart free.
const BONUS_PRODUCTS = new Set(["maps", "canon"]);
const BONUS_WINDOW_MS = 48 * 3600e3;
// Map-series deadline (weekly_broadcast.py SERIES_DEADLINE): any Maps or Canon order paid before Fri 1/1/2027 00:00 ET
// (Thu 12/31 11:59 PM ET) gets the Watchers Chart free, joined recently or not. Change both together.
const BONUS_DEADLINE_MS = Date.parse("2027-01-01T05:00:00Z");
const AUDIENCE_ID = "3b01a591-ab63-4933-8603-58e80ad68b32";

/**
 * Stripe sends the signature as a header:
 *   stripe-signature: t=<timestamp>,v1=<hmacSha256>,v0=<legacy>
 * We compute HMAC-SHA256 over `${timestamp}.${rawBody}` using STRIPE_WEBHOOK_SECRET
 * and compare to the v1 entry.
 */
function verifyStripeSignature(rawBody, header, secret) {
  if (!header || !secret) return false;
  const parts = header.split(",").reduce((acc, kv) => {
    const [k, v] = kv.split("=");
    if (!acc[k]) acc[k] = [];
    acc[k].push(v);
    return acc;
  }, {});
  const timestamp = (parts.t || [])[0];
  const v1Sigs = parts.v1 || [];
  if (!timestamp || v1Sigs.length === 0) return false;

  // Reject events older than 5 minutes (replay-attack defense).
  const tsNum = parseInt(timestamp, 10);
  if (Math.abs(Date.now() / 1000 - tsNum) > 300) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(signedPayload, "utf8")
    .digest("hex");

  // Timing-safe compare against ANY of the provided v1 signatures.
  return v1Sigs.some((sig) => {
    try {
      return (
        sig.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
      );
    } catch {
      return false;
    }
  });
}

/**
 * True when the buyer joined the list no more than 48h before they paid. Resend takes the email
 * as the contact id. Not on the list (404) or any lookup failure = no bonus; fulfillment of the
 * paid product is never affected.
 */
async function joinedWithin48h(email, paidAtMs) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !email) return false;
  try {
    const r = await fetch(
      `https://api.resend.com/audiences/${AUDIENCE_ID}/contacts/${encodeURIComponent(email.trim().toLowerCase())}`,
      { headers: { Authorization: `Bearer ${apiKey}` } }
    );
    if (!r.ok) return false;
    const c = await r.json();
    // Resend sends "2026-12-16 23:12:47.407533+00"; Date.parse needs "T" and "+00:00".
    const joined = Date.parse(String(c.created_at || "").replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
    if (!Number.isFinite(joined)) return false;
    const age = paidAtMs - joined;
    return age >= 0 && age <= BONUS_WINDOW_MS;
  } catch (err) {
    console.error("bonus lookup failed:", err.message);
    return false;
  }
}

async function sendFulfillmentEmail(email, productKey, idempotencyKey) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY missing");
  }
  const tpl = TEMPLATES.purchase[productKey];
  if (!tpl) throw new Error(`no purchase template for ${productKey}`);
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  // Idempotency key = stripe-{event.id}. Stripe retries the same event id on
  // failure/replay; Resend dedupes on this key so a retried webhook never sends
  // a second copy of the fulfillment email.
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers,
    body: JSON.stringify({
      from: "Hidden Epoch <noreply@hiddenepoch.com>",
      to: [email],
      reply_to: "foztunc97@gmail.com",
      subject: tpl.subject,
      html: tpl.html,
      tags: [{ name: "flow", value: "purchase" }, { name: "product", value: productKey }],
    }),
  });
  if (!r.ok) {
    const errBody = await r.text().catch(() => "");
    throw new Error(`Resend API ${r.status}: ${errBody.slice(0, 200)}`);
  }
}

/**
 * Report the completed sale to GA4 via the Measurement Protocol so GA4 can join
 * it to the visit that drove it. attribution.js stamps the GA4 client id onto the
 * Stripe buy link as client_reference_id; Stripe surfaces it on the completed
 * session. GA4 already holds that client's source/medium/campaign, so sending a
 * `purchase` keyed on the same client id is all that is needed for attribution.
 *
 * Best-effort only. Analytics must never block fulfillment or cause a webhook
 * retry (which would be a duplicate purchase event), so every failure is
 * swallowed and logged. No GA4_API_SECRET or no client id = skip silently.
 */
async function reportGa4Purchase(session, productKey, product) {
  const apiSecret = process.env.GA4_API_SECRET;
  if (!apiSecret) return; // not configured yet; wire the env var to turn this on
  // Only report real money. checkout.session.completed can fire before an async
  // payment settles, so require a paid session when the status is present.
  if (session.payment_status && session.payment_status !== "paid") {
    console.log(`GA4 skip: session ${session.id} not paid (${session.payment_status})`);
    return;
  }
  // Prefer the GA4 client id passed through checkout; otherwise fall back to a
  // stable id derived from the Stripe session so a confirmed sale with no
  // attribution is still COUNTED as revenue instead of dropped. Fatih 2026-11-17:
  // GA4 read $0 for 90 days because every buy page lacked the GA4 client id (and
  // drip links pass an email-spot tag, not a client id), so this skipped the event
  // for every real sale. A real GA4 client id looks like "1234567890.0987654321";
  // anything else (an email_drip_dN tag, empty) gets a stable per-session fallback.
  // transaction_id = session.id dedupes replays/retries on GA4's own side.
  const rawRef = session.client_reference_id || "";
  const clientId = /^\d{6,}\.\d{6,}$/.test(rawRef) ? rawRef : `stripe.${session.id}`;
  const value =
    typeof session.amount_total === "number" ? session.amount_total / 100 : 0;
  const currency = (session.currency || "usd").toUpperCase();
  const body = {
    client_id: clientId,
    events: [
      {
        name: "purchase",
        params: {
          transaction_id: session.id,
          value,
          currency,
          items: [
            {
              item_id: productKey,
              item_name: product.headerTitle,
              price: value,
              quantity: 1,
            },
          ],
        },
      },
    ],
  };
  try {
    const r = await fetch(
      `https://www.google-analytics.com/mp/collect?measurement_id=${GA4_MEASUREMENT_ID}&api_secret=${encodeURIComponent(
        apiSecret
      )}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }
    );
    // GA4 MP returns 204 on success and does not report payload errors here.
    if (!r.ok) {
      console.error(
        `GA4 purchase report non-OK ${r.status} for session ${session.id}`
      );
    } else {
      console.log(
        `GA4 purchase reported: ${currency} ${value} client ${clientId} session ${session.id}`
      );
    }
  } catch (err) {
    console.error("GA4 purchase report failed:", err.message);
  }
}

/**
 * Cancel any still-scheduled abandoned-checkout reminders for this buyer
 * (scheduled by checkout-start.js). Resend's list has no recipient filter, so we
 * walk recent emails newest-first and stop once past the 50h reminder window.
 * Best-effort: never blocks fulfillment or triggers a webhook retry.
 */
async function cancelCartReminders(email) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !email) return;
  const target = email.trim().toLowerCase();
  const cutoff = Date.now() - 50 * 3600e3;
  const headers = { Authorization: `Bearer ${apiKey}` };
  let after = null;
  let cancelled = 0;
  try {
    for (let page = 0; page < 15; page++) {
      const url = `https://api.resend.com/emails?limit=100${after ? `&after=${after}` : ""}`;
      const r = await fetch(url, { headers });
      if (!r.ok) {
        console.error(`cart cancel: list ${r.status}`);
        return;
      }
      const { data = [], has_more } = await r.json();
      for (const e of data) {
        const to = (e.to || []).map((x) => String(x).toLowerCase());
        if (e.last_event === "scheduled" && to.includes(target)) {
          const c = await fetch(`https://api.resend.com/emails/${e.id}/cancel`, { method: "POST", headers });
          if (c.ok) cancelled++;
          else console.error(`cart cancel: ${e.id} ${c.status}`);
        }
      }
      const last = data[data.length - 1];
      if (!has_more || !last || Date.parse(last.created_at) < cutoff) break;
      after = last.id;
    }
    if (cancelled) console.log(`cart cancel: ${cancelled} reminder(s) cancelled`);
  } catch (err) {
    console.error("cart cancel failed:", err.message);
  }
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("STRIPE_WEBHOOK_SECRET not configured");
    return { statusCode: 500, body: "Server misconfigured" };
  }

  const rawBody = event.body || "";
  const sigHeader =
    event.headers["stripe-signature"] || event.headers["Stripe-Signature"];

  if (!verifyStripeSignature(rawBody, sigHeader, secret)) {
    console.error("Stripe signature verification failed");
    return { statusCode: 400, body: "Invalid signature" };
  }

  let evt;
  try {
    evt = JSON.parse(rawBody);
  } catch {
    return { statusCode: 400, body: "Invalid JSON" };
  }

  if (evt.type !== "checkout.session.completed") {
    // Acknowledge unrelated events without action.
    return { statusCode: 200, body: "Ignored event type" };
  }

  const session = evt.data && evt.data.object ? evt.data.object : {};
  const email =
    (session.customer_details && session.customer_details.email) ||
    session.customer_email;

  if (!email) {
    console.error("checkout.session.completed missing email:", session.id);
    return { statusCode: 200, body: "No email on session, manual followup required" };
  }

  const productKey =
    (session.metadata && session.metadata.product) ||
    PAYMENT_LINKS[session.payment_link];
  const product = PRODUCTS[productKey];
  if (!product) {
    console.error(
      `Unknown product on Stripe event ${evt.id}, session ${session.id} (${email}): metadata=${
        session.metadata && session.metadata.product
      } payment_link=${session.payment_link}, manual followup required`
    );
    // 500 so Stripe retries and the failure stays visible in the dashboard,
    // rather than a silent 200 no-op. An unmapped link is an error, not an
    // event to swallow. Event id is logged for manual fulfillment.
    return { statusCode: 500, body: `Unknown product on event ${evt.id}, manual followup required` };
  }

  // Everything this order owes the buyer. The primary product keeps the original idempotency key; the
  // bump and the bonus get their own, so a retried event never double-sends any of them.
  const owed = [[productKey, `stripe-${evt.id}`]];
  if (session.payment_link === MAPS_BUMP_LINK && (session.amount_subtotal || 0) >= MAPS_BUMP_SUBTOTAL) {
    owed.push(["canon", `stripe-${evt.id}-canon`]);
  }
  const paidAtMs = (session.created || Math.floor(Date.now() / 1000)) * 1000;
  if (BONUS_PRODUCTS.has(productKey) && (paidAtMs < BONUS_DEADLINE_MS || (await joinedWithin48h(email, paidAtMs)))) {
    owed.push(["bonus_watchers", `stripe-${evt.id}-bonus`]);
  }

  try {
    for (const [key, idem] of owed) await sendFulfillmentEmail(email, key, idem);
    console.log(`Fulfillment email(s) sent to ${email} for session ${session.id}: ${owed.map((o) => o[0]).join(", ")}`);
    // Best-effort analytics and reminder cleanup after fulfillment is secured; never throw.
    await reportGa4Purchase(session, productKey, product);
    await cancelCartReminders(email);
    return { statusCode: 200, body: "Fulfillment email sent" };
  } catch (err) {
    console.error("Fulfillment email failed:", err.message);
    // Return 500 so Stripe retries the webhook (it auto-retries up to 3 days).
    return { statusCode: 500, body: `Fulfillment failed: ${err.message}` };
  }
};
exports._internal = { cancelCartReminders };
