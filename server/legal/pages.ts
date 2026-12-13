// ─── Legal + support pages (P0 fix 8, December 2026) ─────────────────────────
// Served at /privacy, /terms and /support by server/index.ts (same URLs as
// before — store listings and native builds link here). Kept as a TS module,
// not static files, so the esbuild server bundle needs no copy step.
//
// SUPPORT_EMAIL: set to the business support mailbox (e.g. support@chainggangpoker.com)
// once it exists. Until then the existing address is used so nothing breaks.
//
// This copy describes what the code does as of the P0 build. If behaviour
// changes (new SDK, new data use, retention job, yearly Stripes drip), update
// this file in the same release. Have counsel review before publishing.

const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL?.trim() || "dgm.entertainment2026@gmail.com";
const LAST_UPDATED = "December 13, 2026";
const COMPANY = "DGM Entertainment LLC";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, ch => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!
  ));
}

const mail = `<a href="mailto:${escapeHtml(SUPPORT_EMAIL)}">${escapeHtml(SUPPORT_EMAIL)}</a>`;

const STYLE = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
         background: #0a0a0e; color: #d4d4d8; line-height: 1.7; padding: 24px 16px 64px; }
  .wrap { max-width: 680px; margin: 0 auto; }
  .logo { font-size: 13px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #C9A227; margin-bottom: 32px; }
  h1 { font-size: clamp(22px, 5vw, 30px); font-weight: 700; color: #f4f4f5; margin-bottom: 8px; }
  .meta { font-size: 13px; color: rgba(255,255,255,0.35); margin-bottom: 40px; }
  h2 { font-size: 16px; font-weight: 600; color: #f4f4f5; margin: 36px 0 10px; padding-bottom: 6px; border-bottom: 1px solid rgba(255,255,255,0.08); }
  h3 { font-size: 14px; font-weight: 600; color: #e4e4e7; margin: 20px 0 6px; }
  p { margin-bottom: 12px; font-size: 15px; }
  ul { padding-left: 20px; margin-bottom: 12px; }
  li { font-size: 15px; margin-bottom: 6px; }
  a { color: #C9A227; text-decoration: none; }
  a:hover { text-decoration: underline; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 14px; }
  th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.08); }
  th { color: #f4f4f5; font-weight: 600; }
  .notice { background: rgba(201,162,39,0.10); border: 1px solid rgba(201,162,39,0.25); border-radius: 8px; padding: 14px 18px; margin-bottom: 20px; font-size: 14px; }
  .contact-card { background: rgba(201,162,39,0.08); border: 1px solid rgba(201,162,39,0.25); border-radius: 12px; padding: 20px 24px; margin-bottom: 32px; }
  .contact-card .label { font-size: 11px; font-weight: 700; letter-spacing: 0.10em; text-transform: uppercase; color: rgba(255,255,255,0.40); margin-bottom: 6px; }
  .contact-card .email { font-size: 18px; font-weight: 700; color: #C9A227; }
  .contact-card .note { font-size: 13px; color: rgba(255,255,255,0.40); margin-top: 6px; }
  .faq-item { margin-bottom: 28px; }
  .footer { margin-top: 56px; padding-top: 20px; border-top: 1px solid rgba(255,255,255,0.08); font-size: 13px; color: rgba(255,255,255,0.30); }
`;

function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title} — Chain Gang Poker</title>
  <style>${STYLE}</style>
</head>
<body>
  <div class="wrap">
    <div class="logo">Chain Gang Poker</div>
${body}
    <div class="footer">
      &copy; 2026 ${COMPANY}. All rights reserved.
      &nbsp;·&nbsp; <a href="/terms">Terms of Use</a>
      &nbsp;·&nbsp; <a href="/privacy">Privacy Policy</a>
      &nbsp;·&nbsp; <a href="/support">Support</a>
      &nbsp;·&nbsp; <a href="/">Back to Chain Gang Poker</a>
    </div>
  </div>
</body>
</html>`;
}

// ─── Privacy Policy ───────────────────────────────────────────────────────────

export const PRIVACY_HTML = page("Privacy Policy", `
    <h1>Privacy Policy</h1>
    <p class="meta">${COMPANY} &nbsp;·&nbsp; Last updated: ${LAST_UPDATED}</p>

    <p>
      This Privacy Policy explains what information ${COMPANY} ("we", "us", "our") collects when
      you use Chain Gang Poker (the "Game") on Android, iOS or the web, how we use it, who we share
      it with, and the choices you have. Chain Gang Poker is a social card game played with virtual
      chips; no real money is wagered.
    </p>

    <h2>Information We Collect</h2>
    <h3>Information you give us</h3>
    <ul>
      <li><strong>Account details</strong> — email address, display name and password (stored only as a one-way hash) if you register.</li>
      <li><strong>Messages and reports</strong> — table chat, crew chat, and any reports you file about other players.</li>
      <li><strong>Support requests</strong> — anything you send to our support address.</li>
    </ul>
    <h3>Information created when you play</h3>
    <ul>
      <li><strong>Identifiers</strong> — a player ID created by the Game, a guest credential and app installation ID stored on your device, and session tokens.</li>
      <li><strong>Gameplay and balances</strong> — hands and races played, results, chip and Stripes balances, and a ledger of every balance change, XP, achievements, cosmetics, friends, blocks, crew membership and recently seated players.</li>
      <li><strong>Purchases</strong> — the store transaction or purchase token, product, price, order ID and verification result for every in-app purchase and subscription. We never receive your card number or billing address.</li>
      <li><strong>Usage analytics</strong> — in-game events we record ourselves (for example screens opened, modes played, session length), with your player ID, platform and app version.</li>
      <li><strong>Device and technical data</strong> — IP address, device model, operating system, app version, and error and crash details.</li>
      <li><strong>Advertising data</strong> — if you watch an optional rewarded ad, Google AdMob collects device identifiers (such as the Android Advertising ID or, where you allow it, Apple's IDFA), IP address and ad-interaction data. We receive a confirmation that the ad was completed so we can grant the reward.</li>
      <li><strong>Push notification token</strong> — if you allow notifications, a Firebase Cloud Messaging / Apple Push token for your device.</li>
    </ul>

    <h2>How We Use Information</h2>
    <ul>
      <li>To run the Game: accounts, multiplayer tables, chips and Stripes balances, crews, friends and leaderboards.</li>
      <li>To verify purchases and subscriptions with Google Play or the Apple App Store, deliver what you bought, and process refunds and chargebacks.</li>
      <li>To show optional rewarded ads and grant their rewards.</li>
      <li>To send notifications you have enabled and account emails such as password resets.</li>
      <li>To keep the Game fair and safe: detect cheating, collusion, fraud and abuse, enforce our Terms, and review reports.</li>
      <li>To diagnose crashes and errors and improve the Game.</li>
      <li>To meet legal, tax and accounting obligations.</li>
    </ul>

    <h2>Who We Share Information With</h2>
    <p><strong>We do not sell your personal information for money.</strong> We share it only with the service providers that run parts of the Game for us, with app stores to process purchases, and when the law requires it.</p>
    <table>
      <tr><th>Provider</th><th>What they do</th><th>What they receive</th></tr>
      <tr><td>Google AdMob (Google LLC)</td><td>Serves optional rewarded ads</td><td>Advertising ID / IDFA where permitted, IP address, device information, ad interactions</td></tr>
      <tr><td>Firebase Cloud Messaging (Google LLC) and Apple Push Notification service</td><td>Deliver push notifications</td><td>Device push token, notification content</td></tr>
      <tr><td>Sentry (Functional Software, Inc.)</td><td>Crash and error reporting</td><td>Error details, device and app information, IP address, player ID when attached to an error</td></tr>
      <tr><td>Google Play and Apple App Store</td><td>Process payments and subscriptions</td><td>Purchase verification requests; they hold your payment details under their own policies</td></tr>
      <tr><td>Resend</td><td>Sends account emails such as password resets</td><td>Email address and email content</td></tr>
      <tr><td>Replit and Google Cloud</td><td>Hosting, database and infrastructure</td><td>All Game data, stored on our behalf</td></tr>
    </table>
    <p>
      Google may use information it collects through AdMob to serve and measure ads, which may be
      personalized depending on your device's ad settings and, where required, your consent. You
      can reset or delete your advertising ID or limit ad tracking in your device settings
      (Android: Settings → Privacy → Ads; iOS: Settings → Privacy &amp; Security → Tracking).
      Google's practices are described at
      <a href="https://policies.google.com/technologies/partner-sites">policies.google.com/technologies/partner-sites</a>.
    </p>
    <p>We may also disclose information if required by law, to protect the rights, safety or property of our players or the public, or as part of a merger, acquisition or sale of assets, in which case this policy continues to apply.</p>

    <h2>Deleting Your Account</h2>
    <p>
      You can delete your account at any time from the Delete Account option in the app's account
      settings, or by emailing ${mail}. Deletion takes effect immediately:
    </p>
    <ul>
      <li><strong>Removed:</strong> your email address, display name, password, guest credential, avatar and cosmetics in use, friends, blocks, crew membership, crew chat messages, push tokens and all sessions. Your chip and Stripes balances are forfeited.</li>
      <li><strong>Kept, de-identified:</strong> purchase and subscription records and the chip and Stripes ledger, linked only to an internal ID, for as long as we need them for tax, accounting, refund and chargeback handling, fraud prevention and legal obligations. Game records such as hand and race results also reference only that internal ID.</li>
      <li><strong>Not cancelled automatically:</strong> an active Google Play or App Store subscription. Cancel it in your store account to stop future charges.</li>
    </ul>

    <h2>Data Retention</h2>
    <ul>
      <li>Account and gameplay data: while your account exists, then as described above.</li>
      <li>Guest accounts: your progress, balances and items persist on your guest account until you register it, delete it, or clear the app data on your device. Daily and hourly bonus timers run on their own schedules and never erase your progress.</li>
      <li>Usage analytics events: 13 months, then deleted automatically.</li>
      <li>Purchase, subscription and balance ledgers: as long as required for legal, tax, accounting and fraud-prevention purposes.</li>
      <li>Reports and moderation records: as long as needed to keep the Game safe.</li>
      <li>Crash reports and server logs: according to our providers' retention settings, generally no longer than needed to fix problems.</li>
    </ul>

    <h2>Your Choices and Rights</h2>
    <ul>
      <li>Change your display name and avatar in the Game; turn notifications off in the Game or your device settings.</li>
      <li>Rewarded ads are always optional.</li>
      <li>Depending on where you live (for example California, the EU or the UK), you may have rights to access, correct, delete or receive a copy of your personal information, and to object to or restrict certain uses. Email ${mail} to make a request. We will not discriminate against you for using these rights.</li>
    </ul>

    <h2>Security</h2>
    <p>
      Connections are encrypted (HTTPS/WSS), passwords and session tokens are stored only as hashes,
      and purchases are verified server-side with the stores. No system is perfectly secure, and we
      cannot guarantee absolute security.
    </p>

    <h2>Children</h2>
    <p>
      The Game is for players 17 and older, the minimum age enforced by the Game's age gate. We do not
      knowingly collect personal information from anyone under 17. If you believe a child has given
      us personal information, contact us and we will delete it.
    </p>

    <h2>Where Data Is Processed</h2>
    <p>We and our providers process data in the United States. By using the Game you understand your information will be processed there.</p>

    <h2>Changes to This Policy</h2>
    <p>
      When we change this policy we update the "Last updated" date above, and for material changes we
      will give notice in the Game. Continuing to use the Game after a change means you accept the
      updated policy.
    </p>

    <h2>Contact Us</h2>
    <p>${COMPANY}<br />${mail}</p>
`);

// ─── Terms of Use ─────────────────────────────────────────────────────────────

export const TERMS_HTML = page("Terms of Use", `
    <h1>Terms of Use</h1>
    <p class="meta">${COMPANY} &nbsp;·&nbsp; Last updated: ${LAST_UPDATED}</p>

    <div class="notice">
      <strong>Not Real Money Gambling.</strong> Chain Gang Poker is a free-to-play social card game.
      Chips and Stripes have no real-world monetary value and can never be exchanged for cash, prizes
      or anything of value outside the Game. No real money is wagered.
    </div>

    <h2>1. Acceptance of Terms</h2>
    <p>
      By downloading, installing or playing Chain Gang Poker (the "Game"), you agree to these Terms of
      Use ("Terms") and to our <a href="/privacy">Privacy Policy</a>. If you do not agree, do not use the
      Game. These Terms are a legal agreement between you and ${COMPANY} ("we", "us", "our").
    </p>

    <h2>2. Eligibility</h2>
    <p>You must be at least 17 years old to use the Game, the minimum age enforced by the Game's age gate.</p>

    <h2>3. The Game</h2>
    <p>
      Chain Gang Poker offers social poker variants and Lady Luck races played with virtual chips, for
      entertainment only. Features, modes, rewards and prices may change over time.
    </p>

    <h2>4. Virtual Currency and Items</h2>
    <ul>
      <li><strong>Chips</strong> are used at the tables. You can get chips free (daily and hourly rewards, wins, promotions, optional rewarded ads, rescue offers) or buy chip packs directly, including limited-time offers such as the bust-rescue offer and the first-purchase bundle.</li>
      <li><strong>Stripes (◆)</strong> are a premium currency used for cosmetics, time bank and other items. You can buy Stripes packs or receive Stripes from subscriptions and promotions.</li>
      <li><strong>Club chips</strong> bought for a crew are credited to that crew's chip bank and distributed by the crew's leaders.</li>
    </ul>
    <p>
      Virtual currency and items are licensed to you, not sold. They have no real-world value, are
      not your property, and cannot be sold, traded or redeemed outside the Game. The only transfers
      allowed are the Game's built-in features, such as table chip gifts and crew chip-bank
      distributions. We may manage, regulate, modify or remove virtual currency and items, including
      when we fix errors or enforce these Terms.
    </p>

    <h2>5. Purchases</h2>
    <ul>
      <li>Purchases are made through Google Play or the Apple App Store and are subject to their payment terms.</li>
      <li>Purchases are final and non-refundable except as required by law or the store's refund policy. To request a refund, use Google Play's or Apple's refund process.</li>
      <li>If a purchase is refunded, reversed or charged back, we remove the chips, Stripes, items or subscription benefits it delivered. If they have already been spent, your balance may become lower.</li>
      <li>Prices are shown in the store at the time of purchase and may vary by country.</li>
    </ul>

    <h2>6. Subscriptions</h2>
    <p>Chain Pro and Diamond Elite are auto-renewing subscriptions offered on a monthly or yearly basis where available.</p>
    <ul>
      <li>Your store account is charged at confirmation of purchase and again at each renewal, within 24 hours before the current period ends, unless you cancel at least 24 hours before it ends.</li>
      <li>Manage or cancel in your store account: Google Play → Payments &amp; subscriptions → Subscriptions, or iPhone Settings → your name → Subscriptions. Deleting the app or your Game account does not cancel a subscription.</li>
      <li>After cancelling, benefits continue until the end of the paid period.</li>
      <li>Each plan includes a monthly Stripes grant. Monthly plans receive it when the plan starts and at each renewal; yearly plans receive it when the plan starts and then every month of the year, including the renewal month. Granted Stripes are non-refundable except as stated in section 5.</li>
      <li>If a payment fails, the store may give a grace period during which benefits continue; if payment is not recovered, benefits end.</li>
      <li>We may change prices or benefits with notice as required by the store and by law.</li>
    </ul>

    <h2>7. Accounts</h2>
    <ul>
      <li>You are responsible for your account, its credentials and all activity on it.</li>
      <li>Guest accounts are stored on your device and your progress persists — it is not reset on a timer. Register with an email to protect your place in the yard and recover your account on another device; if you lose the device or clear the app data before registering, a guest account may not be recoverable.</li>
      <li>One account per person. Do not share, sell or transfer accounts.</li>
      <li>You can delete your account at any time in the app (account settings → Delete Account). Deletion is permanent: balances, items and progress are forfeited and cannot be restored. See the Privacy Policy for what is removed and what we keep.</li>
    </ul>

    <h2>8. Fair Play and Prohibited Conduct</h2>
    <p>You agree not to:</p>
    <ul>
      <li>Use cheats, bots, exploits, automation or unauthorized software, or exploit bugs (report them instead)</li>
      <li>Collude or manipulate game outcomes, including chip dumping or multi-accounting</li>
      <li>Harass, threaten, impersonate or abuse other players</li>
      <li>Buy, sell or trade accounts, chips or Stripes outside the Game</li>
      <li>Reverse-engineer, decompile or interfere with the Game or its servers</li>
      <li>Use the Game for any unlawful purpose</li>
    </ul>
    <p>We may warn, suspend or permanently ban accounts and remove virtual currency or items gained through violations, without refund.</p>

    <h2>9. Advertising</h2>
    <p>The Game offers optional rewarded ads served by Google AdMob. Rewards are granted only after the ad network confirms the ad was completed.</p>

    <h2>10. No Real Money Gambling</h2>
    <p>
      The Game is social entertainment. All play uses virtual chips. There is no real-money wagering and
      no way to win real money or prizes. Success in the Game does not imply future success at real-money
      gambling.
    </p>

    <h2>11. Intellectual Property</h2>
    <p>All content in the Game, including graphics, game modes, code, sounds and text, is owned by or licensed to ${COMPANY}. You may not copy, distribute or create derivative works without our written permission.</p>

    <h2>12. Disclaimers</h2>
    <p>The Game is provided "as is" and "as available", without warranties of any kind. We do not promise it will be uninterrupted or error-free.</p>

    <h2>13. Limitation of Liability</h2>
    <p>To the fullest extent permitted by law, ${COMPANY} is not liable for indirect, incidental, special, consequential or punitive damages, or for loss of virtual currency, items or account access. Nothing in these Terms limits rights you have under consumer protection laws that cannot be waived.</p>

    <h2>14. Changes to These Terms</h2>
    <p>We may update these Terms. We will change the "Last updated" date and, for material changes, give notice in the Game. Continuing to use the Game after a change means you accept the updated Terms.</p>

    <h2>15. Governing Law</h2>
    <p>These Terms are governed by the laws of the United States and the state in which ${COMPANY} is organized, without regard to conflict-of-law rules, except where your local law requires otherwise.</p>

    <h2>16. Contact</h2>
    <p>${COMPANY}<br />${mail}</p>
`);

// ─── Support ──────────────────────────────────────────────────────────────────

export const SUPPORT_HTML = page("Support", `
    <h1>Support</h1>
    <p class="meta">${COMPANY} &nbsp;·&nbsp; We typically respond within 2 business days</p>

    <h2>Contact Us</h2>
    <div class="contact-card">
      <div class="label">Email Support</div>
      <div class="email">${mail}</div>
      <div class="note">Account issues, purchase problems, bug reports, privacy requests or anything else.</div>
    </div>
    <p>Please include your in-game display name. For purchase issues, include the order number from your Google Play or App Store receipt.</p>

    <h2>Frequently Asked Questions</h2>

    <div class="faq-item">
      <h3>What is Chain Gang Poker?</h3>
      <p>A free-to-play social card game with Badugi, Flushed Up, Box Chevy and Lady Luck. All play uses virtual chips — no real money is ever wagered.</p>
    </div>

    <div class="faq-item">
      <h3>Do I need an account?</h3>
      <p>You can play as a guest, and your progress persists — there is no daily reset. Tap <strong>Log In / Register</strong> to protect your account and play on any device.</p>
    </div>

    <div class="faq-item">
      <h3>I forgot my password.</h3>
      <p>Tap <strong>Forgot password?</strong> on the login screen. If the email doesn't arrive within a few minutes, check spam or contact us.</p>
    </div>

    <div class="faq-item">
      <h3>What can I buy?</h3>
      <p>Chip packs, Stripes packs (◆), club chip packs for your crew, occasional limited-time offers, and the Chain Pro and Diamond Elite subscriptions. All purchases go through Google Play or the App Store. Chips and Stripes have no real-world value.</p>
    </div>

    <div class="faq-item">
      <h3>I paid but didn't get my chips or Stripes.</h3>
      <p>Verification usually takes seconds. Close and reopen the app — pending purchases are re-checked automatically. If it still hasn't arrived after 10 minutes, email us with your display name and store order number.</p>
    </div>

    <div class="faq-item">
      <h3>How do I cancel my subscription?</h3>
      <ul>
        <li><strong>Android:</strong> Google Play → profile icon → Payments &amp; subscriptions → Subscriptions → Chain Gang Poker → Cancel.</li>
        <li><strong>iPhone / iPad:</strong> Settings → your name → Subscriptions → Chain Gang Poker → Cancel Subscription.</li>
      </ul>
      <p>Benefits continue until the end of the period you paid for. Deleting the app or your account does not cancel a subscription.</p>
    </div>

    <div class="faq-item">
      <h3>How do I delete my account?</h3>
      <p>In the app, open account settings and choose <strong>Delete Account</strong>. It takes effect immediately and can't be undone; balances and items are forfeited. You can also email ${mail} from the address on your account. Cancel any subscription in your store account first. See the <a href="/privacy">Privacy Policy</a> for what is removed and what we keep.</p>
    </div>

    <div class="faq-item">
      <h3>How do I report a player?</h3>
      <p>Open the player menu at the table and tap <strong>Report</strong>, or email us with the player's display name and what happened.</p>
    </div>

    <div class="faq-item">
      <h3>Is this real money gambling?</h3>
      <p>No. All chips are virtual and have no real-world value. You cannot win or cash out real money.</p>
    </div>

    <h2>Legal</h2>
    <p><a href="/terms">Terms of Use</a> &nbsp;·&nbsp; <a href="/privacy">Privacy Policy</a></p>
`);
