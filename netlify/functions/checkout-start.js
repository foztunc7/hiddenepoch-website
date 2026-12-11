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
const LIBRARY_URL = "https://hiddenepoch.com/forbidden-library/";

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
  "7sY28sf076NY26XgdyeZ200": "canon",
  "7sY5kE05d6NYcLBaTeeZ201": "case_files",
  "5kQdRa2dlc8i26XaTeeZ202": "maps",
  dRm5kEbNVdcm5j94uQeZ204: "watchers",
};

const LIBRARY_PS =
  "P.S. Want the whole shelf instead? The Forbidden Library holds this plus four more volumes, the Hidden Canon, the Case Files, the Map Collection and the Watchers Chart, for $27. Bought one at a time they run $59.";

const library = (price) => ({
  name: "The Forbidden Library",
  price,
  emails: [
    {
      subject: "You left the Library open",
      heading: "You were one click from the shelf.",
      body: [
        "In 363 AD a council at Laodicea decided which books you were allowed to read. Earlier today you got one click away from reading the ones they cut.",
        `The Hidden Canon, the Classified Case Files, the Mystery Map Collection, the Watchers Chart and the Reading Order are still sitting at checkout, exactly where you left them. Five volumes, $${price}, in your inbox the minute you finish.`,
      ],
      cta: "Finish opening the Library",
    },
    {
      subject: "14 books they cut are still in your cart",
      heading: "They spent sixteen centuries keeping these off your shelf.",
      body: [
        "Enoch names the 200 Watchers who came down on Mount Hermon, rank by rank, and what each one taught. That book was voted out. The Gospel of Thomas sat sealed in a jar at Nag Hammadi until 1945. The Piri Reis map drew a coastline nobody had officially reached yet.",
        "All of it is in the Forbidden Library, with the names of the men who made each cut and the order it happened in. Most people only ever see the 60-second version. You were about to get the whole record.",
      ],
      cta: `Read it tonight, $${price}`,
    },
    {
      subject: "Last reminder: the Forbidden Library",
      heading: "This is the last email we send about it.",
      body: [
        `Bought one at a time, the five volumes run $59. On one shelf they're $${price}, delivered instantly, yours to keep.`,
        "After this we stop reminding you, and the edit goes back to being something you heard about in a short. If you want the full record, this is the moment.",
      ],
      cta: "Open the Library now",
    },
  ],
});

const PRODUCTS = {
  forbidden_library: library(27),
  forbidden_library_24: library(24),
  canon: {
    name: "The Hidden Canon",
    price: "27.99",
    emails: [
      {
        subject: "Your copy of the Hidden Canon is still waiting",
        heading: "You were one click from the books they cut.",
        body: [
          "Fourteen books the early church cut, hid or condemned. Earlier today you got to checkout and stopped one step short.",
          "Every book comes with its manuscript ID and the politics behind its removal. 90 pages, in your inbox the minute you finish.",
        ],
        cta: "Finish your order",
      },
      {
        subject: "They voted Enoch out. You almost read it back in.",
        heading: "A council decided you would never read these.",
        body: [
          "Enoch names the 200 Watchers, rank by rank. Thomas was sealed in a jar until 1945. Jubilees survived only because one church in Ethiopia refused to let it go.",
          "The Hidden Canon puts all fourteen back in your hands with the receipts. Most people only ever hear about them. You were about to read them.",
        ],
        cta: "Read the Hidden Canon tonight",
      },
      {
        subject: "Last reminder: the Hidden Canon",
        heading: "This is the last email we send about it.",
        body: [
          "After this we stop reminding you. One thing worth knowing first: the Forbidden Library holds the Hidden Canon plus four more volumes for $27, less than the Canon alone.",
          "Either way, the books they cut are one click away. This is the moment.",
        ],
        cta: "Take the whole Library, $27",
        ctaLibrary: true,
      },
    ],
  },
  case_files: {
    name: "The Classified Case Files",
    price: "19",
    emails: [
      {
        subject: "Your case files are still sealed",
        heading: "You were one click from opening the files.",
        body: [
          "The Great Pyramid, Gobekli Tepe and the Antikythera Mechanism. Three full dossiers, every official explanation tested until it cracks. Earlier today you stopped one step short.",
          "They're still at checkout, exactly where you left them. $19, in your inbox the minute you finish.",
        ],
        cta: "Open the case files",
      },
      {
        subject: "Gobekli Tepe was buried on purpose",
        heading: "Someone buried it. On purpose. 11,000 years ago.",
        body: [
          "Gobekli Tepe was deliberately backfilled. The Antikythera Mechanism has gearing nobody matched for over a thousand years. The Great Pyramid sits aligned to true north within a twentieth of a degree.",
          "The Case Files lay out the timelines, the exhibits and a committed verdict on each one. You were about to read them.",
        ],
        cta: "Read the files tonight, $19",
      },
      {
        subject: "Last reminder: the Classified Case Files",
        heading: "This is the last email we send about it.",
        body: [
          "After this we stop reminding you, and the three sites go back to being something you heard about in a short. If you want the full file, this is the moment.",
        ],
        cta: "Open the case files now",
        ps: LIBRARY_PS,
      },
    ],
  },
  maps: {
    name: "The Mystery Map Collection",
    price: "9",
    emails: [
      {
        subject: "Your maps are still waiting",
        heading: "You were one click from the maps.",
        body: [
          "13 maps that charted coastlines and cities nobody had officially reached yet, restored from museum scans. Earlier today you stopped one step short.",
          "They're still at checkout. $9, print-ready up to 24 inches, in your inbox the minute you finish.",
        ],
        cta: "Get the maps",
      },
      {
        subject: "Piri Reis drew a coast nobody had reached",
        heading: "1513. A coastline that wasn't supposed to be known.",
        body: [
          "The Piri Reis map of 1513 traces a southern coastline its maker had no official way to know. The Catalan Atlas, the Tabula Rogeriana and Mercator's world sit beside it.",
          "The collection restores all 13 at full resolution, with the story behind every chart. You were about to have them on your wall.",
        ],
        cta: "Get all 13 maps, $9",
      },
      {
        subject: "Last reminder: the Mystery Map Collection",
        heading: "This is the last email we send about it.",
        body: [
          "After this we stop reminding you. 13 restored maps for $9 is the cheapest door into the record they edited. This is the moment.",
        ],
        cta: "Get the maps now",
        ps: LIBRARY_PS,
      },
    ],
  },
  watchers: {
    name: "The Watchers Chart",
    price: "3",
    emails: [
      {
        subject: "Your Watchers Chart is still waiting",
        heading: "You were one click from the 200.",
        body: [
          "The 200 angels who descended in the Book of Enoch, named rank by rank, with what each one taught humankind. Earlier today you stopped one step short.",
          "It's still at checkout. $3, print-ready, in your inbox the minute you finish.",
        ],
        cta: "Get the chart",
      },
      {
        subject: "Azazel taught them weapons. Who taught the rest?",
        heading: "Enoch names every one of them.",
        body: [
          "Azazel taught metalwork and war. Baraqiel taught astrology. Kokabiel, the constellations. The Book of Enoch records who taught what, and the church voted the book out.",
          "The Watchers Chart puts all of it on one page. You were about to have it.",
        ],
        cta: "Get the Watchers Chart, $3",
      },
      {
        subject: "Last reminder: the Watchers Chart",
        heading: "This is the last email we send about it.",
        body: ["After this we stop reminding you. If you want the 200 on one page, this is the moment."],
        cta: "Get the chart now",
        ps: LIBRARY_PS,
      },
    ],
  },
};

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function renderEmail(e, product, buyUrl) {
  const href = e.ctaLibrary ? LIBRARY_URL : buyUrl;
  const p = (t, extra = "") =>
    `<p style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-size:17px;line-height:1.66;color:#d9d2c2;${extra}">${esc(t)}</p>`;
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="color-scheme" content="dark" /></head>
<body style="margin:0;padding:0;background:#070502;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#070502;"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#0a0805;">
<tr><td align="center" style="padding:38px 24px 24px;background:#0d0a06;border-bottom:1px solid #2a2212;">
<img src="https://hiddenepoch.com/assets/logo-mark.jpg" width="60" height="60" alt="Hidden Epoch" style="width:60px;height:60px;border-radius:50%;display:block;border:1px solid #6b5a22;margin:0 auto;" />
<div style="font-family:Georgia,serif;font-weight:bold;color:#d4af37;letter-spacing:0.28em;font-size:21px;margin-top:14px;">HIDDEN EPOCH</div>
</td></tr>
<tr><td style="padding:44px 40px 20px;">
<p style="margin:0 0 13px;font-family:Georgia,serif;font-size:11px;letter-spacing:0.28em;text-transform:uppercase;color:#c99a3a;">${esc(product.name)}</p>
<h2 style="margin:0 0 22px;font-family:Georgia,serif;font-size:27px;line-height:1.28;font-weight:normal;color:#f0ead8;">${esc(e.heading)}</h2>
${e.body.map((t) => p(t)).join("\n")}
<a href="${esc(href)}" style="display:block;background:#d4af37;color:#0a0805;font-family:Georgia,serif;font-weight:bold;letter-spacing:0.09em;text-transform:uppercase;font-size:15px;line-height:1.3;padding:17px 22px;text-decoration:none;border-radius:2px;text-align:center;margin:30px 0 26px;">${esc(e.cta)}</a>
${e.ps ? p(e.ps, "font-size:15px;color:#9a9484;") : ""}
</td></tr>
<tr><td style="padding:24px 40px 34px;border-top:1px solid #1e180c;text-align:center;">
<p style="margin:0;font-family:Georgia,serif;font-size:12px;line-height:1.6;color:#6e6858;">You're getting this because you started a checkout at hiddenepoch.com. If you already finished, thank you, ignore this. Three reminders at most, then we stop.</p>
</td></tr>
</table></td></tr></table>
</body></html>`;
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
  const idBase = crypto.createHash("sha256").update(`${email}|${productKey}|${day}`).digest("hex").slice(0, 32);
  const now = Date.now();
  const results = [];
  for (const { stage, delayH } of STAGES) {
    const e = product.emails[stage - 1];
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
        html: renderEmail(e, product, buyUrl(code, email, stage)),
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
  const statuses = await schedule(apiKey, email, productKey, code);
  console.log(`checkout-start ${productKey} scheduled ${statuses.join(",")}`);
  return { statusCode: 200, body: "ok" };
};

// Exposed for local preview rendering.
exports._internal = { PRODUCTS, LINKS, renderEmail, buyUrl };
