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

const PRODUCTS = {
  watchers: {
    subject: "Your Watchers Chart is ready (download inside)",
    headerTitle: "The Watchers Chart",
    intro:
      "Your Watchers Chart is ready. The 200 angels who descended in the Book of Enoch, named rank by rank, with the role each one taught humankind and the verse that records it.",
    boxHeading: "Download your chart",
    ctaLabel: "Download The Watchers Chart",
    downloadUrl:
      "https://hiddenepoch.com/private/watchers/dl-h1dd3n-watchers-v1-2026-private/TheWatchersChart.pdf",
    meta: "Print-ready PDF · Personal license · DRM-free",
    crossSell: [
      {
        name: "The Hidden Canon",
        price: "$27.99",
        url: "https://hiddenepoch.com/canon/",
        blurb:
          "90 pages, 14 books the early church cut, hid, or condemned, each with its manuscript ID and the politics behind its removal.",
      },
      {
        name: "The Classified Case Files",
        price: "$19",
        url: "https://hiddenepoch.com/case-files/",
        blurb:
          "Three full dossiers: the Great Pyramid, Gobekli Tepe, and the Antikythera Mechanism. Every official explanation tested until it cracks.",
      },
    ],
    footerLine:
      "You're receiving this because you purchased The Watchers Chart at hiddenepoch.com",
  },
  canon: {
    subject: "Your copy of The Hidden Canon (download inside)",
    headerTitle: "The Hidden Canon",
    intro:
      "Your copy of The Hidden Canon is ready. 90 pages, 14 books the early church cut, hid, or condemned, with manuscript IDs and the political reasons each was excluded.",
    boxHeading: "Download your PDF",
    ctaLabel: "Download The Hidden Canon",
    downloadUrl:
      "https://hiddenepoch.com/private/canon/dl-h1dd3n-canon-v1-2026-private/TheHiddenCanon.pdf",
    meta: "PDF · 6.5 MB · Personal license · DRM-free",
    crossSell: [
      {
        name: "The Classified Case Files",
        price: "$19",
        url: "https://hiddenepoch.com/case-files/",
        blurb:
          "Three full dossiers: the Great Pyramid, Gobekli Tepe, and the Antikythera Mechanism. Every official explanation tested until it cracks.",
      },
      {
        name: "The Mystery Map Collection",
        price: "$9",
        url: "https://hiddenepoch.com/maps/",
        blurb:
          "13 maps that charted coastlines and cities no one had officially reached yet, restored from museum scans and print-ready.",
      },
    ],
    footerLine:
      "You're receiving this because you purchased The Hidden Canon at hiddenepoch.com",
  },
  case_files: {
    subject: "Your Classified Case Files are ready (downloads inside)",
    headerTitle: "The Classified Case Files",
    intro:
      "Your case files are ready. Three full investigation dossiers, the Great Pyramid, Gobekli Tepe, and the Antikythera Mechanism, with timelines, evidence exhibits, and a committed verdict on every file.",
    boxHeading: "Open your download page",
    ctaLabel: "Download your case files",
    downloadUrl:
      "https://hiddenepoch.com/private/case-files/dl-h1dd3n-cases-v1-2026-private/",
    meta: "3 dossiers · Evidence exhibits · PDF · Personal license",
    crossSell: [
      {
        name: "The Hidden Canon",
        price: "$27.99",
        url: "https://hiddenepoch.com/canon/",
        blurb:
          "90 pages, 14 books the early church cut, hid, or condemned, each with its manuscript ID and the politics behind its removal.",
      },
      {
        name: "The Mystery Map Collection",
        price: "$9",
        url: "https://hiddenepoch.com/maps/",
        blurb:
          "13 maps that charted coastlines and cities no one had officially reached yet, restored from museum scans and print-ready.",
      },
    ],
    footerLine:
      "You're receiving this because you purchased The Classified Case Files at hiddenepoch.com",
  },
  maps: {
    subject: "Your Mystery Map Collection is ready (downloads inside)",
    headerTitle: "The Mystery Map Collection",
    intro:
      "Your maps are ready. 13 historical maps restored from museum scans, each in five print-ready formats up to 24 inches, plus the collection briefing with the story behind every chart.",
    boxHeading: "Open your download page",
    ctaLabel: "Download your maps",
    downloadUrl:
      "https://hiddenepoch.com/private/maps/dl-h1dd3n-maps-v1-2026-private/",
    meta: "13 maps · 65 print files · Briefing PDF · Personal license",
    crossSell: [
      {
        name: "The Hidden Canon",
        price: "$27.99",
        url: "https://hiddenepoch.com/canon/",
        blurb:
          "90 pages, 14 books the early church cut, hid, or condemned, each with its manuscript ID and the politics behind its removal.",
      },
      {
        name: "The Classified Case Files",
        price: "$19",
        url: "https://hiddenepoch.com/case-files/",
        blurb:
          "Three full dossiers: the Great Pyramid, Gobekli Tepe, and the Antikythera Mechanism. Every official explanation tested until it cracks.",
      },
    ],
    footerLine:
      "You're receiving this because you purchased The Mystery Map Collection at hiddenepoch.com",
  },
  vault: {
    subject: "Your Vault is unlocked (all three downloads inside)",
    headerTitle: "The Vault",
    intro:
      "The Vault is yours. Everything Hidden Epoch has published, in one archive: The Hidden Canon, all three Classified Case Files, and the full Mystery Map Collection. Each download link below is yours to keep.",
    downloads: [
      {
        boxHeading: "The Hidden Canon",
        ctaLabel: "Download The Hidden Canon",
        downloadUrl:
          "https://hiddenepoch.com/private/canon/dl-h1dd3n-canon-v1-2026-private/TheHiddenCanon.pdf",
        meta: "90-page PDF · 6.5 MB",
      },
      {
        boxHeading: "The Classified Case Files",
        ctaLabel: "Download your case files",
        downloadUrl:
          "https://hiddenepoch.com/private/case-files/dl-h1dd3n-cases-v1-2026-private/",
        meta: "3 dossiers · Evidence exhibits · PDF",
      },
      {
        boxHeading: "The Mystery Map Collection",
        ctaLabel: "Download your maps",
        downloadUrl:
          "https://hiddenepoch.com/private/maps/dl-h1dd3n-maps-v1-2026-private/",
        meta: "13 maps · 65 print files · Briefing PDF",
      },
    ],
    footerLine:
      "You're receiving this because you purchased The Vault at hiddenepoch.com",
  },
  forbidden_library: {
    subject: "The Forbidden Library is yours (everything inside)",
    headerTitle: "The Forbidden Library",
    intro:
      "The Forbidden Library is yours. Every book they removed, every site they sealed, every name they struck, on one shelf: The Hidden Canon, the Classified Case Files, the Mystery Map Collection and the Watchers Chart, with the Reading Order that strings them into a single story. Your private library page below holds every download and never expires.",
    boxHeading: "Open your library",
    ctaLabel: "Open The Forbidden Library",
    downloadUrl:
      "https://hiddenepoch.com/private/forbidden-library/dl-h1dd3n-library-v1-2026-private/",
    meta: "5 volumes · PDFs + print files · Personal license · DRM-free",
    crossSell: [],
    footerLine:
      "You're receiving this because you purchased The Forbidden Library at hiddenepoch.com",
  },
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
  // Canon fulfillment; the regular $27.99 link above stays the evergreen price.
  plink_1UcsfMISxUGM0xgZGhbbVqP7: "canon",
  plink_1U2wgsISxUGM0xgZKrLreqch: "case_files",
  plink_1U2wkSISxUGM0xgZsmxZheA5: "maps",
  plink_1UAWWZISxUGM0xgZX7P1jK3t: "vault",
  plink_1UZQXAISxUGM0xgZAoUuwZt5: "forbidden_library",
  plink_1UZQXuISxUGM0xgZdmzlh2bU: "forbidden_library",
};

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

async function sendFulfillmentEmail(email, customerName, product, idempotencyKey) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY missing");
  }
  const greeting = customerName
    ? `Thank you, ${customerName}.`
    : "Thank you for your order.";

  const downloads = product.downloads || [
    {
      boxHeading: product.boxHeading,
      ctaLabel: product.ctaLabel,
      downloadUrl: product.downloadUrl,
      meta: product.meta,
    },
  ];
  const boxesHtml = downloads
    .map(
      (d) => `
    <div class="download-box">
      <h3>${d.boxHeading}</h3>
      <a href="${d.downloadUrl}">${d.ctaLabel}</a>
      <p class="meta">${d.meta}</p>
    </div>`
    )
    .join("");

  const crossSellHtml = (product.crossSell || []).length
    ? `
    <p class="cross-head">Complete the archive</p>
    ${product.crossSell
      .map(
        (x) => `
    <div class="cross-item">
      <p class="cross-name">${x.name} <span>${x.price}</span></p>
      <p class="cross-blurb">${x.blurb}</p>
      <a href="${x.url}">See it →</a>
    </div>`
      )
      .join("")}`
    : "";

  const html = `
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  body { margin: 0; padding: 0; background: #000000; font-family: Georgia, serif; }
  .wrap { max-width: 600px; margin: 0 auto; background: #000000; }
  .header { background: #000000; border-bottom: 1px solid rgba(212,175,55,0.3); padding: 40px 48px; text-align: center; }
  .header img { width: 64px; height: 64px; border-radius: 50%; border: 1px solid rgba(212,175,55,0.4); }
  .header h1 { font-family: Georgia, serif; font-size: 13px; letter-spacing: 0.3em; text-transform: uppercase; color: #D4AF37; margin: 20px 0 0; }
  .body { padding: 52px 48px; }
  .body h2 { font-family: Georgia, serif; font-size: 26px; color: #f0ead8; margin: 0 0 20px; line-height: 1.35; font-weight: normal; }
  .body p { font-size: 16px; color: #c8c2b4; line-height: 1.75; margin: 0 0 20px; }
  .download-box { background: #0d0a06; border: 1px solid rgba(212,175,55,0.4); padding: 36px; margin: 32px 0; text-align: center; }
  .download-box h3 { font-family: Georgia, serif; font-size: 20px; color: #f0ead8; margin: 0 0 18px; font-weight: normal; }
  .download-box a { display: inline-block; background: #D4AF37; color: #000000; font-family: Georgia, serif; font-size: 13px; letter-spacing: 0.18em; text-transform: uppercase; padding: 16px 36px; text-decoration: none; font-weight: bold; }
  .download-box .meta { font-size: 12px; color: rgba(200,194,180,0.6); margin: 18px 0 0; font-family: Georgia, serif; letter-spacing: 0.05em; }
  .cross-head { font-family: Georgia, serif; font-size: 12px; letter-spacing: 0.28em; text-transform: uppercase; color: #D4AF37; margin: 44px 0 8px; }
  .cross-item { border-top: 1px solid rgba(212,175,55,0.15); padding: 22px 0; }
  .cross-name { font-family: Georgia, serif; font-size: 18px; color: #f0ead8; margin: 0 0 8px; }
  .cross-name span { color: rgba(200,194,180,0.6); font-size: 14px; }
  .cross-blurb { font-size: 14px; color: #c8c2b4; line-height: 1.7; margin: 0 0 14px; }
  .cross-item a { display: inline-block; background: transparent; color: #D4AF37; font-family: Georgia, serif; font-size: 12px; letter-spacing: 0.15em; text-transform: uppercase; padding: 11px 24px; text-decoration: none; font-weight: bold; border: 1px solid #D4AF37; }
  .footer { border-top: 1px solid rgba(212,175,55,0.12); padding: 32px 48px; text-align: center; }
  .footer p { font-size: 12px; color: rgba(200,194,180,0.4); margin: 0 0 8px; }
  .footer a { color: rgba(212,175,55,0.5); }
</style>
</head>
<body>
<div class="wrap">
  <div class="header">
    <img src="https://hiddenepoch.com/assets/logo.jpeg" alt="Hidden Epoch" />
    <h1>${product.headerTitle}</h1>
  </div>

  <div class="body">
    <h2>${greeting}</h2>
    <p>${product.intro}</p>
    ${boxesHtml}

    <p>The download links do not expire. Save the files to your device. If you lose access, reply to this email and we will resend.</p>
    ${crossSellHtml}
    <p>The full series of investigations behind this lives at <a href="https://hiddenepoch.com/archive/" style="color:#D4AF37;">hiddenepoch.com/archive</a>.</p>
  </div>

  <div class="footer">
    <p>${product.footerLine}</p>
    <p><a href="https://hiddenepoch.com">hiddenepoch.com</a></p>
    <p style="margin-top:12px;">© 2026 Hidden Epoch. All rights reserved.</p>
  </div>
</div>
</body>
</html>`.trim();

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
      subject: product.subject,
      html,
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
  const name =
    (session.customer_details && session.customer_details.name) || null;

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

  try {
    await sendFulfillmentEmail(email, name, product, `stripe-${evt.id}`);
    console.log(`Fulfillment email sent to ${email} for session ${session.id}`);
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
