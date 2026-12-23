// subscribe.js: add the address to the Inner Circle audience and send the welcome email.
//
// Welcome email (the field guide delivery). HTML lives in email_templates.json, rendered by
// scripts/build_email_templates.py through the one shared design (scripts/email_kit.py).
// Every capture surface promises the field guide, so every signup gets the same welcome,
// then scripts/drip_runner.py sends the seven "Edit" files from day 1.
const crypto = require("crypto");
const TEMPLATES = require("./email_templates.json");

const AUDIENCE_ID = "3b01a591-ab63-4933-8603-58e80ad68b32";
const CORS = { "Access-Control-Allow-Origin": "*" };

// Signed one-click unsubscribe, verified by unsubscribe.js. Same derivation as
// scripts/email_kit.py unsub_token.
function unsubUrl(email, apiKey) {
  const e = email.trim().toLowerCase();
  const key = crypto.createHash("sha256").update(`unsub:${apiKey}`).digest();
  const t = crypto.createHmac("sha256", key).update(e).digest("hex").slice(0, 32);
  return `https://hiddenepoch.com/.netlify/functions/unsubscribe?e=${encodeURIComponent(e)}&t=${t}`;
}

// Where a signup came from, saved on the Resend contact (first touch: an existing contact returns
// 422 and keeps its original values). Sources, best first: the he_attr cookie that attribution.js
// writes from the landing UTMs, then UTMs on the page URL in the Referer (same-origin fetch sends it
// in full), then the Referer host. Read back with scripts/signup_sources.py.
function signupAttribution(event, form) {
  const h = event.headers || {};
  const clip = (v) => String(v || "").replace(/[^\w.\-/:]/g, "_").slice(0, 80);
  let utm = {};
  const m = String(h.cookie || "").match(/(?:^|;\s*)he_attr=([^;]+)/);
  if (m) {
    try { utm = JSON.parse(decodeURIComponent(m[1])); } catch {}
  }
  let page = "";
  try {
    const ref = new URL(h.referer || h.referrer || "");
    page = ref.pathname;
    if (!utm.utm_source && ref.searchParams.get("utm_source")) {
      utm = Object.fromEntries(["utm_source", "utm_medium", "utm_campaign"].map((k) => [k, ref.searchParams.get(k) || ""]));
    }
  } catch {}
  return {
    signup_source: clip(utm.utm_source || "none"),
    signup_medium: clip(utm.utm_medium),
    signup_campaign: clip(utm.utm_campaign),
    signup_form: clip(form),
    signup_page: clip(page),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 200,
      headers: {
        ...CORS,
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
      body: "",
    };
  }
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  let email;
  let source;
  try {
    const body = JSON.parse(event.body || "{}");
    email = String(body.email || "").trim();
    source = String(body.source || "newsletter");
  } catch {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "Invalid request body" }) };
  }
  if (!email || !email.includes("@")) {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "Valid email required" }) };
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: "Server configuration error" }) };
  }

  try {
    // 1. Add the contact. 422 = already in the audience, treat as success.
    const contactRes = await fetch(`https://api.resend.com/audiences/${AUDIENCE_ID}/contacts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email, unsubscribed: false, properties: signupAttribution(event, source) }),
    });
    if (!contactRes.ok && contactRes.status !== 422) {
      const err = await contactRes.json().catch(() => ({}));
      return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: err.message || "Subscription failed" }) };
    }

    // 2. Send the welcome email.
    const unsub = unsubUrl(email, apiKey);
    const w = TEMPLATES.welcome;
    // A double submit (two forms, a double tap, a back-button resubmit) sends one welcome a day.
    const day = new Date().toISOString().slice(0, 10);
    const idem = crypto.createHash("sha256").update(`${email.toLowerCase()}|${day}`).digest("hex").slice(0, 32);
    const sendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `welcome-${idem}` },
      body: JSON.stringify({
        from: "Jordan at Hidden Epoch <inner-circle@hiddenepoch.com>",
        to: [email],
        reply_to: "foztunc97@gmail.com",
        subject: w.subject,
        html: w.html.split("{{UNSUBSCRIBE_URL}}").join(unsub),
        headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        tags: [
          { name: "flow", value: "welcome" },
          { name: "source", value: source.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60) || "none" },
        ],
      }),
    });
    if (!sendRes.ok) {
      console.error(`welcome send failed ${sendRes.status}: ${(await sendRes.text()).slice(0, 200)}`);
    }

    return { statusCode: 200, headers: CORS, body: JSON.stringify({ success: true }) };
  } catch (err) {
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: "Network error" }) };
  }
};
