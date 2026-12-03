const { Resend } = require("resend");

let resendClient;

function getResendClient() {
  if (!process.env.RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  if (!resendClient) {
    resendClient = new Resend(process.env.RESEND_API_KEY);
  }

  return resendClient;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[char];
  });
}

const INBOXES = {
  support: process.env.SUPPORT_EMAIL || "support@watchtriplem.co.ke",
  billing: process.env.BILLING_EMAIL || "billing@watchtriplem.co.ke",
  info: process.env.INFO_EMAIL || "info@watchtriplem.co.ke",
};
const DEFAULT_FROM = process.env.EMAIL_FROM || `Triple M <${INBOXES.support}>`;

/**
 * Centralized Triple M email sender.
 */
async function sendEmail({
  to,
  subject,
  html,
  text,
  replyTo = INBOXES.support,
  from = DEFAULT_FROM,
}) {
  if (!to || !subject || (!html && !text)) {
    throw new Error("Recipient, subject and email content are required");
  }

  const { data, error } = await getResendClient().emails.send({
    from,
    to,
    subject,
    html,
    text,
    ...(replyTo ? { replyTo } : {}),
  });

  if (error) {
    console.error("Resend delivery error:", error);
    throw new Error(`Email delivery failed: ${error.message}`);
  }

  console.log("Triple M email accepted:", data.id);

  return {
    success: true,
    messageId: data.id,
  };
}

/**
 * Password reset email.
 * Existing auth.controller.js remains compatible.
 */
async function sendPasswordResetEmail({ to, resetUrl }) {
  const safeUrl = escapeHtml(resetUrl);

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Reset your password</title>
</head>

<body style="margin:0;padding:0;background:#150f19;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0"
    style="background:#150f19;padding:40px 16px;">
    <tr>
      <td align="center">

        <table width="100%"
          style="max-width:520px;background:#221828;border-radius:16px;border:1px solid rgba(255,255,255,0.08);overflow:hidden;">

          <tr>
            <td style="padding:32px 28px 16px;text-align:center;">
              <h1 style="margin:0;font-size:24px;line-height:1.3;color:#ffffff;">
                Reset your password
              </h1>

              <p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:#a1a1aa;">
                We received a request to reset the password for your Triple M account.
              </p>
            </td>
          </tr>

          <tr>
            <td style="padding:8px 28px 24px;text-align:center;">
              <a href="${safeUrl}"
                style="display:inline-block;background:#eab54d;color:#241800;text-decoration:none;font-weight:700;font-size:15px;padding:14px 28px;border-radius:12px;">
                Reset Password
              </a>
            </td>
          </tr>

          <tr>
            <td style="padding:0 28px 24px;">
              <p style="margin:0;font-size:13px;line-height:1.6;color:#a1a1aa;text-align:center;">
                This link expires in
                <strong style="color:#e4e4e7;">15 minutes</strong>.
                If you didn't request this, you can safely ignore this email.
              </p>
            </td>
          </tr>

          <tr>
            <td style="padding:0 28px 28px;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#71717a;text-align:center;word-break:break-all;">
                Or copy and paste this link into your browser:
                <br />
                <a href="${safeUrl}" style="color:#eab54d;text-decoration:none;">
                  ${safeUrl}
                </a>
              </p>
            </td>
          </tr>

        </table>

        <p style="margin:24px 0 0;font-size:12px;color:#52525b;">
          &copy; ${new Date().getFullYear()} Triple M
        </p>

      </td>
    </tr>
  </table>
</body>
</html>
`;

  const text = `
Reset your Triple M password

We received a request to reset your password.

Reset your password here:
${resetUrl}

This link expires in 15 minutes.

If you didn't request this, you can safely ignore this email.

Triple M
`;

  return sendEmail({
    to,
    subject: "Reset your Triple M password",
    html,
    text,
    replyTo: INBOXES.support,
  });
}

const TOPIC_LABELS = {
  support: "Support",
  billing: "Billing",
  info: "General",
};
const oneLine = (v) =>
  String(v)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[<>"]/g, "")
    .trim();

async function sendContactMessageEmail({
  name,
  email,
  topic,
  subject,
  message,
}) {
  const inbox = INBOXES[topic] ? topic : "support";
  const label = TOPIC_LABELS[inbox];
  const cleanName = oneLine(name);
  const cleanSubject = oneLine(subject || "") || "New message";

  const html = `
<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#111;">
  <p><strong>Topic:</strong> ${escapeHtml(label)}<br>
  <strong>From:</strong> ${escapeHtml(cleanName)} &lt;${escapeHtml(email)}&gt;<br>
  <strong>Subject:</strong> ${escapeHtml(cleanSubject)}</p>
  <div style="white-space:pre-wrap;border-left:3px solid #eab54d;padding-left:12px;">${escapeHtml(message)}</div>
  <p style="font-size:12px;color:#666;">Sent from the Triple M contact form. Reply to answer the sender.</p>
</div>`;
  const text = `Topic: ${label}\nFrom: ${cleanName} <${email}>\nSubject: ${cleanSubject}\n\n${message}`;

  return sendEmail({
    to: INBOXES[inbox],
    subject: `[${label}] ${cleanSubject}`,
    html,
    text,
    from: `Triple M Contact Form <${INBOXES.support}>`,
    replyTo: `${cleanName} <${email}>`, // hitting Reply answers the visitor
  });
}

/**
 * Welcome email after successful registration
 */
async function sendWelcomeEmail({ to, name }) {
  const displayName = escapeHtml(name || "there");
  const siteUrl = process.env.FRONTEND_URL || "https://watchtriplem.co.ke";
  const supportEmail = INBOXES.support;

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Welcome to Triple M</title>
</head>
<body style="margin:0;padding:0;background:#0f0b13;font-family:Arial,Helvetica,sans-serif;color:#f4edf6;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f0b13;padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:560px;background:#1a1322;border-radius:18px;border:1px solid rgba(255,255,255,0.08);overflow:hidden;">

          <!-- Header -->
          <tr>
            <td style="padding:28px 28px 18px;border-bottom:1px solid rgba(255,255,255,0.06);">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="left" style="font-size:20px;font-weight:700;letter-spacing:0.3px;color:#ffffff;">
                    Triple M
                  </td>
                  <td align="right" style="font-size:12px;color:#a1a1aa;">
                    Welcome email
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Hero -->
          <tr>
            <td style="padding:36px 28px 8px;text-align:left;">
              <p style="margin:0 0 10px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#eab54d;">
                You're in
              </p>
              <h1 style="margin:0;font-size:28px;line-height:1.25;color:#ffffff;">
                Welcome to Triple M, ${displayName}
              </h1>
              <p style="margin:14px 0 0;font-size:15px;line-height:1.65;color:#c4c0c8;">
                Your account is ready. Browse movies and shows, save titles to My List, and subscribe when you want full streaming access.
              </p>
            </td>
          </tr>

          <!-- CTA -->
          <tr>
            <td style="padding:22px 28px 8px;">
              <a href="${escapeHtml(siteUrl)}"
                 style="display:inline-block;background:#eab54d;color:#241800;text-decoration:none;font-weight:700;font-size:15px;padding:14px 24px;border-radius:12px;">
                Start watching
              </a>
            </td>
          </tr>

          <!-- Features -->
          <tr>
            <td style="padding:24px 28px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#150f19;border:1px solid rgba(255,255,255,0.06);border-radius:14px;">
                <tr>
                  <td style="padding:18px 18px 6px;font-size:14px;line-height:1.6;color:#ddd6e2;">
                    <strong style="color:#ffffff;">What you can do now</strong>
                  </td>
                </tr>
                <tr>
                  <td style="padding:0 18px 16px;font-size:14px;line-height:1.7;color:#b7b0bd;">
                    • Explore trending movies and series<br/>
                    • Save favorites to My List<br/>
                    • Subscribe anytime to unlock full playback
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Secondary text -->
          <tr>
            <td style="padding:18px 28px 30px;">
              <p style="margin:0;font-size:13px;line-height:1.6;color:#8b8491;">
                Need help getting started? Reply to this email or contact
                <a href="mailto:${escapeHtml(supportEmail)}" style="color:#eab54d;text-decoration:none;">
                  ${escapeHtml(supportEmail)}
                </a>.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:18px 28px;background:#140f18;border-top:1px solid rgba(255,255,255,0.06);">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#6f6875;">
                © ${new Date().getFullYear()} Triple M ·
                <a href="${escapeHtml(siteUrl)}" style="color:#9a93a0;text-decoration:none;">watchtriplem.co.ke</a>
              </p>
              <p style="margin:8px 0 0;font-size:11px;line-height:1.5;color:#5c5560;">
                You received this email because an account was created with this address.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;

  const text = `
Welcome to Triple M, ${name || "there"}

Your account is ready.

Browse movies and shows, save titles to My List, and subscribe when you want full streaming access.

Start watching: ${siteUrl}

Need help? ${supportEmail}

© ${new Date().getFullYear()} Triple M
`;

  return sendEmail({
    to,
    subject: "Welcome to Triple M",
    html,
    text,
    replyTo: INBOXES.support,
  });
}

/**
 * Subscription reminder (before expiry)
 * daysLeft: number of days remaining
 */
async function sendSubscriptionReminderEmail({
  to,
  name,
  expiresAt,
  daysLeft,
  planLabel,
}) {
  const displayName = escapeHtml(name || "there");
  const siteUrl = process.env.FRONTEND_URL || "https://watchtriplem.co.ke";
  const profileUrl = `${siteUrl}/profile`;
  const expiryText = expiresAt
    ? new Date(expiresAt).toLocaleString("en-KE", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "soon";

  const urgency =
    daysLeft <= 1
      ? "Your subscription ends tomorrow."
      : `Your subscription ends in ${daysLeft} days.`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Subscription reminder</title>
</head>
<body style="margin:0;padding:0;background:#150f19;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#150f19;padding:40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" style="max-width:520px;background:#221828;border-radius:16px;border:1px solid rgba(255,255,255,0.08);overflow:hidden;">
          <tr>
            <td style="padding:32px 28px 12px;text-align:center;">
              <h1 style="margin:0;font-size:22px;line-height:1.3;color:#ffffff;">
                Subscription reminder
              </h1>
              <p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:#a1a1aa;">
                Hi ${displayName}, ${escapeHtml(urgency)}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 28px 20px;text-align:center;">
              <p style="margin:0;font-size:14px;line-height:1.6;color:#d4d4d8;">
                ${planLabel ? `Plan: <strong style="color:#e4e4e7;">${escapeHtml(planLabel)}</strong><br/>` : ""}
                Expires: <strong style="color:#e4e4e7;">${escapeHtml(expiryText)}</strong>
              </p>
              <p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:#a1a1aa;">
                Renew now to keep streaming without interruption.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 28px;text-align:center;">
              <a href="${escapeHtml(profileUrl)}"
                 style="display:inline-block;background:#eab54d;color:#241800;text-decoration:none;font-weight:700;font-size:15px;padding:14px 28px;border-radius:12px;">
                Renew subscription
              </a>
            </td>
          </tr>
        </table>
        <p style="margin:24px 0 0;font-size:12px;color:#52525b;">
          &copy; ${new Date().getFullYear()} Triple M
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
`;

  const text = `
Subscription reminder

Hi ${name || "there"}, ${urgency}

${planLabel ? `Plan: ${planLabel}\n` : ""}Expires: ${expiryText}

Renew here: ${profileUrl}

Triple M
`;

  return sendEmail({
    to,
    subject:
      daysLeft <= 1
        ? "Your Triple M subscription ends tomorrow"
        : `Your Triple M subscription ends in ${daysLeft} days`,
    html,
    text,
    replyTo: INBOXES.billing,
  });
}

/**
 * Formal subscription payment receipt
 */
async function sendPaymentReceiptEmail({
  to,
  name,
  planLabel,
  amountKes,
  currency = "KES",
  expiresAt,
  paidAt,
  mpesaReceipt,
  reference, // your providerPaymentId / internal ref
  phone,
}) {
  const displayName = escapeHtml(name || "Customer");
  const siteUrl = process.env.FRONTEND_URL || "https://watchtriplem.co.ke";
  const supportEmail = INBOXES.billing || INBOXES.support;

  const amountText = `${currency} ${Number(amountKes || 0).toFixed(0)}`;
  const paidAtText = paidAt
    ? new Date(paidAt).toLocaleString("en-KE", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : new Date().toLocaleString("en-KE", {
        dateStyle: "medium",
        timeStyle: "short",
      });
  const expiryText = expiresAt
    ? new Date(expiresAt).toLocaleString("en-KE", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";

  const receiptNo = escapeHtml(mpesaReceipt || reference || `TM-${Date.now()}`);

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Payment receipt</title>
</head>
<body style="margin:0;padding:0;background:#0f0b13;font-family:Arial,Helvetica,sans-serif;color:#f4edf6;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f0b13;padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:560px;background:#1a1322;border-radius:18px;border:1px solid rgba(255,255,255,0.08);overflow:hidden;">

          <!-- Header -->
          <tr>
            <td style="padding:28px 28px 18px;border-bottom:1px solid rgba(255,255,255,0.06);">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td align="left" style="font-size:20px;font-weight:700;color:#ffffff;">
                    Triple M
                  </td>
                  <td align="right" style="font-size:12px;color:#a1a1aa;">
                    Payment receipt
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Title -->
          <tr>
            <td style="padding:28px 28px 6px;">
              <p style="margin:0 0 8px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#eab54d;">
                Receipt
              </p>
              <h1 style="margin:0;font-size:24px;line-height:1.3;color:#ffffff;">
                Payment confirmed
              </h1>
              <p style="margin:12px 0 0;font-size:14px;line-height:1.6;color:#c4c0c8;">
                Hi ${displayName}, thank you for your payment. Your subscription is active.
              </p>
            </td>
          </tr>

          <!-- Receipt box -->
          <tr>
            <td style="padding:18px 28px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                style="background:#150f19;border:1px solid rgba(255,255,255,0.08);border-radius:14px;">
                <tr>
                  <td style="padding:16px 18px;font-size:13px;line-height:1.8;color:#d4d4d8;">
                    <table width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;color:#d4d4d8;">
                      <tr>
                        <td style="padding:4px 0;color:#9a93a0;">Receipt No.</td>
                        <td align="right" style="padding:4px 0;color:#ffffff;font-weight:700;">${receiptNo}</td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0;color:#9a93a0;">Date paid</td>
                        <td align="right" style="padding:4px 0;">${escapeHtml(paidAtText)}</td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0;color:#9a93a0;">Billed to</td>
                        <td align="right" style="padding:4px 0;">${displayName}</td>
                      </tr>
                      ${
                        phone
                          ? `<tr>
                        <td style="padding:4px 0;color:#9a93a0;">Phone</td>
                        <td align="right" style="padding:4px 0;">${escapeHtml(String(phone))}</td>
                      </tr>`
                          : ""
                      }
                      ${
                        reference
                          ? `<tr>
                        <td style="padding:4px 0;color:#9a93a0;">Reference</td>
                        <td align="right" style="padding:4px 0;word-break:break-all;">${escapeHtml(String(reference))}</td>
                      </tr>`
                          : ""
                      }
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Line item -->
          <tr>
            <td style="padding:12px 28px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
                style="border:1px solid rgba(255,255,255,0.08);border-radius:14px;overflow:hidden;">
                <tr style="background:#150f19;">
                  <td style="padding:12px 16px;font-size:12px;color:#9a93a0;text-transform:uppercase;letter-spacing:0.04em;">
                    Description
                  </td>
                  <td align="right" style="padding:12px 16px;font-size:12px;color:#9a93a0;text-transform:uppercase;letter-spacing:0.04em;">
                    Amount
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;font-size:14px;color:#f4edf6;border-top:1px solid rgba(255,255,255,0.06);">
                    ${escapeHtml(planLabel || "Subscription")}<br/>
                    <span style="font-size:12px;color:#9a93a0;">Valid until ${escapeHtml(expiryText)}</span>
                  </td>
                  <td align="right" style="padding:14px 16px;font-size:14px;font-weight:700;color:#eab54d;border-top:1px solid rgba(255,255,255,0.06);">
                    ${escapeHtml(amountText)}
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;font-size:14px;font-weight:700;color:#ffffff;border-top:1px solid rgba(255,255,255,0.06);">
                    Total paid
                  </td>
                  <td align="right" style="padding:14px 16px;font-size:16px;font-weight:700;color:#eab54d;border-top:1px solid rgba(255,255,255,0.06);">
                    ${escapeHtml(amountText)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- CTA -->
          <tr>
            <td style="padding:20px 28px 10px;">
              <a href="${escapeHtml(siteUrl + "/profile")}"
                 style="display:inline-block;background:#eab54d;color:#241800;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:12px;">
                View billing history
              </a>
            </td>
          </tr>

          <!-- Help -->
          <tr>
            <td style="padding:10px 28px 28px;">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#8b8491;">
                Questions about this payment? Contact
                <a href="mailto:${escapeHtml(supportEmail)}" style="color:#eab54d;text-decoration:none;">
                  ${escapeHtml(supportEmail)}
                </a>.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:16px 28px;background:#140f18;border-top:1px solid rgba(255,255,255,0.06);">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#6f6875;">
                © ${new Date().getFullYear()} Triple M ·
                <a href="${escapeHtml(siteUrl)}" style="color:#9a93a0;text-decoration:none;">watchtriplem.co.ke</a>
              </p>
              <p style="margin:6px 0 0;font-size:11px;color:#5c5560;">
                This is an automated receipt for your records.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;

  const text = `
TRIPLE M — PAYMENT RECEIPT

Hi ${name || "Customer"}, thank you for your payment.

Receipt No.: ${mpesaReceipt || reference || "N/A"}
Date paid: ${paidAtText}
Plan: ${planLabel || "Subscription"}
Amount: ${amountText}
Valid until: ${expiryText}
${phone ? `Phone: ${phone}` : ""}
${reference ? `Reference: ${reference}` : ""}

View billing history: ${siteUrl}/profile

Questions? ${supportEmail}

© ${new Date().getFullYear()} Triple M
`;

  return sendEmail({
    to,
    subject: `Receipt: ${planLabel || "Subscription"} — ${amountText}`,
    html,
    text,
    replyTo: INBOXES.billing,
  });
}

/**
 * Send an administrator's reply to a contact message.
 */
async function sendContactReplyEmail({
  to,
  name,
  subject,
  message,
  originalMessage,
  reference,
}) {
  const supportEmail = INBOXES.support;

  const displayName = escapeHtml(name || "there");

  const safeSubject = escapeHtml(subject);

  const safeMessage = escapeHtml(message).replace(/\r?\n/g, "<br />");

  const safeOriginalMessage = escapeHtml(originalMessage || "").replace(
    /\r?\n/g,
    "<br />",
  );

  const safeReference = escapeHtml(reference);

  const html = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport"
    content="width=device-width, initial-scale=1.0" />
  <title>${safeSubject}</title>
</head>

<body style="
  margin:0;
  padding:0;
  background:#150f19;
  font-family:Arial,Helvetica,sans-serif;
  color:#f4edf6;
">
  <table role="presentation" width="100%"
    cellpadding="0" cellspacing="0"
    style="background:#150f19;padding:32px 12px;">

    <tr>
      <td align="center">

        <table role="presentation" width="100%"
          cellpadding="0" cellspacing="0"
          style="
            max-width:580px;
            background:#221828;
            border-radius:18px;
            border:1px solid #38283f;
            overflow:hidden;
          ">

          <!-- Gold accent -->
          <tr>
            <td style="height:4px;background:#eab54d;"></td>
          </tr>

          <!-- Brand header -->
          <tr>
            <td style="
              padding:28px;
              border-bottom:1px solid #38283f;
            ">

              <p style="
                margin:0;
                font-size:22px;
                font-weight:700;
                color:#eab54d;
              ">
                TRIPLE M MOVIES
              </p>

              <p style="
                margin:6px 0 0;
                font-size:11px;
                font-weight:600;
                letter-spacing:2px;
                color:#a1a1aa;
              ">
                CUSTOMER SUPPORT
              </p>
            </td>
          </tr>

          <!-- Introduction -->
          <tr>
            <td style="padding:30px 28px 8px;">

              <h1 style="
                margin:0;
                font-size:25px;
                line-height:1.4;
                color:#ffffff;
              ">
                We're here to help.
              </h1>

              <p style="
                margin:14px 0 0;
                font-size:14px;
                line-height:1.7;
                color:#bdb4c4;
              ">
                Hello ${displayName},
              </p>

              <p style="
                margin:8px 0 0;
                font-size:14px;
                line-height:1.7;
                color:#bdb4c4;
              ">
                Thank you for reaching out to Triple M Movies.
                Here's a response to your recent inquiry.
              </p>
            </td>
          </tr>

          <!-- Subject -->
          <tr>
            <td style="padding:18px 28px 0;">

              <div style="
                padding:14px 16px;
                background:#150f19;
                border:1px solid #38283f;
                border-radius:10px;
              ">

                <p style="
                  margin:0;
                  font-size:10px;
                  font-weight:700;
                  letter-spacing:1px;
                  color:#eab54d;
                ">
                  REGARDING
                </p>

                <p style="
                  margin:6px 0 0;
                  font-size:14px;
                  font-weight:600;
                  color:#ffffff;
                  overflow-wrap:anywhere;
                ">
                  ${safeSubject}
                </p>
              </div>
            </td>
          </tr>

          <!-- Administrator response -->
          <tr>
            <td style="padding:26px 28px;">

              <div style="
                font-size:15px;
                line-height:1.85;
                color:#e3dce7;
                overflow-wrap:anywhere;
              ">
                ${safeMessage}
              </div>

              <p style="
                margin:28px 0 0;
                font-size:14px;
                line-height:1.7;
                color:#bdb4c4;
              ">
                Kind regards,<br />

                <strong style="color:#eab54d;">
                  Triple M Support Team
                </strong>
              </p>
            </td>
          </tr>

          <!-- Original message -->
          ${
            originalMessage
              ? `
          <tr>
            <td style="padding:0 28px 24px;">

              <div style="
                border-left:3px solid #eab54d;
                background:#150f19;
                border-radius:0 10px 10px 0;
                padding:16px;
              ">

                <p style="
                  margin:0 0 10px;
                  font-size:11px;
                  font-weight:700;
                  color:#a1a1aa;
                ">
                  YOUR ORIGINAL MESSAGE
                </p>

                <div style="
                  font-size:12px;
                  line-height:1.7;
                  color:#a1a1aa;
                  overflow-wrap:anywhere;
                ">
                  ${safeOriginalMessage}
                </div>
              </div>
            </td>
          </tr>`
              : ""
          }

          <!-- Follow-up information -->
          <tr>
            <td style="
              padding:22px 28px;
              border-top:1px solid #38283f;
              background:#1b1320;
            ">

              <p style="
                margin:0;
                font-size:13px;
                font-weight:600;
                color:#ffffff;
              ">
                Need further assistance?
              </p>

              <p style="
                margin:8px 0 0;
                font-size:12px;
                line-height:1.7;
                color:#a1a1aa;
              ">
                Simply reply to this email and our support
                team will assist you.
              </p>

              <p style="
                margin:10px 0 0;
                font-size:11px;
                color:#a1a1aa;
              ">
                Reference: ${safeReference}
              </p>

            </td>
          </tr>

        </table>

        <!-- Footer -->
        <p style="
          margin:24px 0 8px;
          font-size:12px;
          color:#a1a1aa;
        ">
          Your world of entertainment.
        </p>

        <a href="https://watchtriplem.co.ke"
          style="
            font-size:12px;
            color:#eab54d;
            text-decoration:none;
          ">
          watchtriplem.co.ke
        </a>

        <p style="
          margin:14px 0 0;
          font-size:11px;
          color:#71717a;
        ">
          &copy; ${new Date().getFullYear()}
          Triple M Movies. All rights reserved.
        </p>

      </td>
    </tr>
  </table>
</body>
</html>
`;

  const text = `
Hello ${name || "there"},

Thank you for contacting Triple M Movies.

${message}

Kind regards,
Triple M Support Team

------------------------------
Your original message:

${originalMessage || ""}
------------------------------

Need further assistance?
Simply reply to this email.

Reference: ${reference}

https://watchtriplem.co.ke
`;

  return sendEmail({
    to,
    subject,
    html,
    text,
    from: `Triple M Support <${supportEmail}>`,
    replyTo: supportEmail,
  });
}

// ==================================================
// ADMINISTRATIVE USER EMAIL
// ==================================================

// ==================================================
// ADMINISTRATIVE USER EMAIL
// ==================================================

async function sendAdminUserEmail({ to, name, subject, message }) {
  const infoEmail = INBOXES.info;
  const supportEmail = INBOXES.support;

  const websiteUrl = "https://watchtriplem.co.ke";
  const contactUrl = `${websiteUrl}/contact`;
  const privacyUrl = `${websiteUrl}/privacy`;

  const year = new Date().getFullYear();

  // ==================================================
  // SAFE LOGO URL
  // ==================================================

  let logoUrl = "";

  try {
    const parsedUrl = new URL(process.env.LOGO_URL || "");

    if (parsedUrl.protocol === "https:") {
      logoUrl = parsedUrl.href;
    }
  } catch {
    // Fall back to text branding if no valid
    // logo URL is configured.
  }

  // ==================================================
  // ESCAPE DYNAMIC EMAIL CONTENT
  // ==================================================

  const safeName = escapeHtml(name || "there");
  const safeSubject = escapeHtml(subject);
  const safeRecipient = escapeHtml(to);
  const safeLogoUrl = escapeHtml(logoUrl);

  const safeInfoEmail = escapeHtml(infoEmail);
  const safeSupportEmail = escapeHtml(supportEmail);

  // Convert blank lines into separate paragraphs
  // while preserving single line breaks.

  const formattedMessage = String(message || "")
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map(
      (paragraph) => `
        <p style="
          margin:0 0 18px;
          font-size:15px;
          line-height:1.85;
          color:#ded5e4;
          overflow-wrap:anywhere;
          word-break:break-word;
        ">
          ${escapeHtml(paragraph).replace(/\r?\n/g, "<br />")}
        </p>
      `,
    )
    .join("");

  const preheader = escapeHtml(
    String(message || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120),
  );

  // ==================================================
  // PROFESSIONAL EMAIL TEMPLATE
  // ==================================================

  const html = `
<!DOCTYPE html>
<html lang="en">

<head>
  <meta charset="utf-8" />

  <meta
    name="viewport"
    content="width=device-width, initial-scale=1.0"
  />

  <meta
    name="color-scheme"
    content="dark"
  />

  <meta
    name="supported-color-schemes"
    content="dark"
  />

  <title>${safeSubject}</title>

  <style>
    body,
    table,
    td,
    a {
      -webkit-text-size-adjust:100%;
      -ms-text-size-adjust:100%;
    }

    table,
    td {
      mso-table-lspace:0pt;
      mso-table-rspace:0pt;
    }

    table {
      border-spacing:0;
    }

    img {
      border:0;
      outline:none;
      text-decoration:none;
      -ms-interpolation-mode:bicubic;
    }

    body {
      margin:0 !important;
      padding:0 !important;
      width:100% !important;
    }

    a {
      color:#eab54d;
    }

    @media only screen and (max-width:600px) {
      .outer-padding {
        padding:20px 10px !important;
      }

      .content-padding {
        padding:28px 22px !important;
      }

      .header-padding {
        padding:30px 20px !important;
      }

      .email-title {
        font-size:26px !important;
        line-height:1.35 !important;
      }

      .footer-padding {
        padding:22px 20px !important;
      }

      .brand-logo {
        width:150px !important;
        max-width:150px !important;
        height:auto !important;
      }

      .cta-link {
        display:block !important;
        text-align:center !important;
      }
    }
  </style>
</head>

<body
  bgcolor="#100c13"
  style="
    margin:0;
    padding:0;
    background-color:#100c13;
    font-family:Arial,Helvetica,sans-serif;
    color:#f4edf6;
  "
>

  <!-- =========================================
       EMAIL INBOX PREVIEW TEXT
  ========================================== -->

  <div style="
    display:none;
    visibility:hidden;
    opacity:0;
    color:transparent;
    height:0;
    width:0;
    max-height:0;
    max-width:0;
    overflow:hidden;
    mso-hide:all;
  ">
    ${preheader}
  </div>

  <!-- =========================================
       OUTER EMAIL CONTAINER
  ========================================== -->

  <table
    role="presentation"
    width="100%"
    cellpadding="0"
    cellspacing="0"
    border="0"
    bgcolor="#100c13"
  >
    <tr>
      <td
        align="center"
        class="outer-padding"
        style="padding:40px 16px;"
      >

        <!-- Top email identification -->

        <table
          role="presentation"
          width="100%"
          cellpadding="0"
          cellspacing="0"
          style="max-width:600px;"
        >
          <tr>
            <td
              align="center"
              style="padding:0 12px 20px;"
            >
              <p style="
                margin:0;
                font-size:10px;
                font-weight:600;
                letter-spacing:1.8px;
                line-height:1.6;
                color:#9f91aa;
                text-transform:uppercase;
              ">
                Official Triple M Movies Communication
              </p>
            </td>
          </tr>
        </table>

        <!-- =====================================
             MAIN EMAIL CARD
        ====================================== -->

        <table
          role="presentation"
          width="100%"
          cellpadding="0"
          cellspacing="0"
          border="0"
          bgcolor="#221828"
          style="
            width:100%;
            max-width:600px;
            background-color:#221828;
            border:1px solid #403047;
            border-radius:18px;
            overflow:hidden;
          "
        >

          <!-- Premium gold accent -->

          <tr>
            <td
              bgcolor="#eab54d"
              style="
                height:4px;
                font-size:0;
                line-height:0;
              "
            >
              &nbsp;
            </td>
          </tr>

          <!-- =================================
               BRAND HEADER AND OFFICIAL LOGO
          ================================== -->

          <tr>
            <td
              align="center"
              bgcolor="#2b1a33"
              class="header-padding"
              style="
                padding:38px 32px;
                background-color:#2b1a33;
                background-image:
                  linear-gradient(
                    135deg,
                    #382344,
                    #221828
                  );
              "
            >

              <a
                href="${websiteUrl}"
                style="
                  display:inline-block;
                  text-decoration:none;
                "
              >

                ${
                  logoUrl
                    ? `
                    <img
                      src="${safeLogoUrl}"
                      alt="Triple M Movies"
                      width="180"
                      class="brand-logo"
                      style="
                        display:block;
                        width:180px;
                        max-width:100%;
                        height:auto;
                        margin:0 auto;
                        color:#eab54d;
                        font-size:22px;
                        font-weight:bold;
                      "
                    />
                  `
                    : `
                    <span style="
                      display:block;
                      font-family:Georgia,serif;
                      font-size:28px;
                      font-weight:bold;
                      letter-spacing:2px;
                      color:#eab54d;
                    ">
                      TRIPLE M MOVIES
                    </span>
                  `
                }

              </a>

              <p style="
                margin:18px 0 0;
                font-size:10px;
                font-weight:600;
                letter-spacing:2.8px;
                line-height:1.8;
                color:#c2afcc;
                text-transform:uppercase;
              ">
                Your world of entertainment
              </p>

            </td>
          </tr>

          <!-- Header separator -->

          <tr>
            <td
              bgcolor="#594239"
              style="
                height:1px;
                line-height:1px;
                font-size:0;
              "
            >
              &nbsp;
            </td>
          </tr>

          <!-- =================================
               MAIN EMAIL CONTENT
          ================================== -->

          <tr>
            <td
              class="content-padding"
              style="padding:40px 36px 28px;"
            >

              <!-- Message category -->

              <p style="
                margin:0 0 14px;
                font-size:10px;
                font-weight:700;
                letter-spacing:2px;
                line-height:1.5;
                color:#eab54d;
                text-transform:uppercase;
              ">
                From the Triple M Team
              </p>

              <!-- Email heading -->

              <h1
                class="email-title"
                style="
                  margin:0;
                  font-family:Georgia,
                    'Times New Roman',serif;
                  font-size:32px;
                  font-weight:700;
                  line-height:1.3;
                  letter-spacing:-0.5px;
                  color:#f4edf6;
                  overflow-wrap:anywhere;
                  word-break:break-word;
                "
              >
                ${safeSubject}
              </h1>

              <!-- Decorative gold underline -->

              <table
                role="presentation"
                cellpadding="0"
                cellspacing="0"
                border="0"
                style="margin:20px 0 28px;"
              >
                <tr>
                  <td
                    width="48"
                    height="3"
                    bgcolor="#eab54d"
                    style="
                      border-radius:4px;
                      font-size:0;
                      line-height:0;
                    "
                  >
                    &nbsp;
                  </td>
                </tr>
              </table>

              <!-- Personalized greeting -->

              <p style="
                margin:0 0 18px;
                font-size:16px;
                font-weight:600;
                line-height:1.7;
                color:#f4edf6;
              ">
                Hello ${safeName},
              </p>

              <!-- Administrative message -->

              ${formattedMessage}

              <!-- Professional signature -->

              <table
                role="presentation"
                width="100%"
                cellpadding="0"
                cellspacing="0"
                border="0"
                style="margin-top:30px;"
              >
                <tr>
                  <td>

                    <p style="
                      margin:0 0 6px;
                      font-size:14px;
                      line-height:1.7;
                      color:#c2b4ca;
                    ">
                      Warm regards,
                    </p>

                    <p style="
                      margin:0;
                      font-size:15px;
                      font-weight:700;
                      line-height:1.6;
                      color:#eab54d;
                    ">
                      The Triple M Movies Team
                    </p>

                    <p style="
                      margin:5px 0 0;
                      font-size:12px;
                      line-height:1.6;
                      color:#a99aae;
                    ">
                      Movies. Series. Together.
                    </p>

                  </td>
                </tr>
              </table>

            </td>
          </tr>

          <!-- =================================
               WEBSITE CALL TO ACTION
          ================================== -->

          <tr>
            <td
              align="center"
              style="padding:12px 28px 36px;"
            >

              <table
                role="presentation"
                cellpadding="0"
                cellspacing="0"
                border="0"
                style="margin:0 auto;"
              >
                <tr>
                  <td
                    align="center"
                    bgcolor="#eab54d"
                    style="
                      background-color:#eab54d;
                      border-radius:10px;
                      border:1px solid #eab54d;
                    "
                  >
                    <a
                      href="${websiteUrl}"
                      class="cta-link"
                      style="
                        display:inline-block;
                        padding:15px 30px;
                        border-radius:10px;
                        font-size:14px;
                        font-weight:700;
                        line-height:1.5;
                        color:#241800;
                        text-decoration:none;
                        mso-padding-alt:0;
                      "
                    >
                      Explore Triple M Movies &nbsp;&rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <p style="
                margin:14px 0 0;
                font-size:11px;
                line-height:1.6;
                color:#a99aae;
              ">
                Your next great movie experience awaits.
              </p>

            </td>
          </tr>

          <!-- =================================
               SUPPORT SECTION
          ================================== -->

          <tr>
            <td
              bgcolor="#1b1320"
              class="footer-padding"
              style="
                padding:26px 36px;
                border-top:1px solid #3c2b45;
              "
            >

              <table
                role="presentation"
                width="100%"
                cellpadding="0"
                cellspacing="0"
                border="0"
              >
                <tr>

                  <!-- Support icon -->

                  <td
                    width="54"
                    valign="top"
                  >
                    <table
                      role="presentation"
                      cellpadding="0"
                      cellspacing="0"
                      border="0"
                    >
                      <tr>
                        <td
                          align="center"
                          valign="middle"
                          width="42"
                          height="42"
                          bgcolor="#38293b"
                          style="
                            border:1px solid #584238;
                            border-radius:10px;
                            font-size:19px;
                            color:#eab54d;
                          "
                        >
                          &#9993;
                        </td>
                      </tr>
                    </table>
                  </td>

                  <!-- Support description -->

                  <td valign="top">

                    <p style="
                      margin:0;
                      font-size:14px;
                      font-weight:700;
                      line-height:1.6;
                      color:#f4edf6;
                    ">
                      We're here for you.
                    </p>

                    <p style="
                      margin:6px 0 10px;
                      font-size:12px;
                      line-height:1.8;
                      color:#b6a8bf;
                    ">
                      Have questions about your account,
                      subscription or streaming experience?
                      Our support team is ready to help.
                    </p>

                    <a
                      href="mailto:${safeSupportEmail}"
                      style="
                        font-size:12px;
                        font-weight:600;
                        line-height:1.6;
                        color:#eab54d;
                        text-decoration:none;
                        word-break:break-word;
                      "
                    >
                      ${safeSupportEmail}
                    </a>

                  </td>
                </tr>
              </table>

            </td>
          </tr>

        </table>

        <!-- =====================================
             EMAIL FOOTER
        ====================================== -->

        <table
          role="presentation"
          width="100%"
          cellpadding="0"
          cellspacing="0"
          border="0"
          style="max-width:600px;"
        >

          <!-- Brand tagline -->

          <tr>
            <td
              align="center"
              style="padding:28px 20px 0;"
            >
              <p style="
                margin:0;
                font-family:Georgia,serif;
                font-size:16px;
                font-weight:700;
                color:#c7b6d0;
              ">
                Entertainment without boundaries.
              </p>
            </td>
          </tr>

          <!-- Navigation links -->

          <tr>
            <td
              align="center"
              style="
                padding:18px 12px;
                font-size:11px;
                line-height:2;
                color:#eab54d;
              "
            >

              <a
                href="${websiteUrl}"
                style="
                  color:#eab54d;
                  text-decoration:none;
                "
              >
                Website
              </a>

              <span style="
                margin:0 8px;
                color:#65576f;
              ">
                &bull;
              </span>

              <a
                href="${contactUrl}"
                style="
                  color:#eab54d;
                  text-decoration:none;
                "
              >
                Contact us
              </a>

              <span style="
                margin:0 8px;
                color:#65576f;
              ">
                &bull;
              </span>

              <a
                href="${privacyUrl}"
                style="
                  color:#eab54d;
                  text-decoration:none;
                "
              >
                Privacy policy
              </a>

            </td>
          </tr>

          <!-- Copyright and recipient information -->

          <tr>
            <td
              align="center"
              style="
                padding:18px 20px 0;
                border-top:1px solid #302538;
              "
            >

              <p style="
                margin:0;
                font-size:11px;
                line-height:1.8;
                color:#a99aae;
              ">
                &copy; ${year} Triple M Movies.
                All rights reserved.
              </p>

              <p style="
                margin:12px 0 0;
                font-size:11px;
                line-height:1.8;
                color:#94859f;
                word-break:break-word;
              ">
                This email was sent by Triple M Movies to
                <span style="color:#b6a8bf;">
                  ${safeRecipient}
                </span>.
              </p>

              <p style="
                margin:10px 0 0;
                font-size:11px;
                line-height:1.8;
                color:#94859f;
              ">
                To respond to this communication,
                simply reply to this email or contact
                <a
                  href="mailto:${safeInfoEmail}"
                  style="
                    color:#c7b6d0;
                    text-decoration:none;
                  "
                >
                  ${safeInfoEmail}
                </a>.
              </p>

            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>

</body>
</html>
`;

  // ==================================================
  // PLAIN TEXT FALLBACK
  // ==================================================

  const text = `
TRIPLE M MOVIES
Your world of entertainment

${subject}

Hello ${name || "there"},

${message}

Warm regards,
The Triple M Movies Team

Movies. Series. Together.

----------------------------------------

Explore Triple M Movies:
${websiteUrl}

Need assistance?
${supportEmail}

For questions regarding this communication:
${infoEmail}

----------------------------------------

Website: ${websiteUrl}
Contact us: ${contactUrl}
Privacy policy: ${privacyUrl}

© ${year} Triple M Movies.
All rights reserved.

This email was sent to ${to}.
`.trim();

  // ==================================================
  // SEND EMAIL
  // ==================================================

  return sendEmail({
    to,
    subject,
    html,
    text,
    from: `Triple M Movies <${infoEmail}>`,
    replyTo: infoEmail,
  });
}

module.exports = {
  INBOXES,
  sendEmail,
  sendPasswordResetEmail,
  sendContactMessageEmail,
  sendWelcomeEmail,
  sendSubscriptionReminderEmail,
  sendPaymentReceiptEmail,
  sendContactReplyEmail,
  sendAdminUserEmail,
};
