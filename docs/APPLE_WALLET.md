# Turning on "Add to Apple Wallet"

The wallet card's **Add to Apple Wallet** button is built and tested. iPhones only accept
passes signed with a certificate from Apple, so the button explains that Wallet isn't set up
yet until you add one. **Print card** works without any of this.

## What you need

- An **Apple Developer Program** membership ($99 a year, enrolled as the company).
- A Mac with Keychain Access, for the certificate steps.

## Steps

1. **Create a Pass Type ID.** In the Apple Developer site go to *Certificates, Identifiers
   & Profiles → Identifiers → +*, choose **Pass Type IDs**, and register an identifier such as
   `pass.health.risingstar.card`.
2. **Create its certificate.** Open the identifier, choose **Create Certificate**, and
   follow the prompts. You make a certificate signing request in *Keychain Access →
   Certificate Assistant → Request a Certificate From a Certificate Authority*. Download
   the `.cer` and double-click it to add it to Keychain.
3. **Export it as .p12.** In Keychain Access, find *Pass Type ID: pass.health.risingstar.card*,
   expand it so the private key shows, select both, then *File → Export Items* as
   `pass.p12` with a password.
4. **Download Apple's WWDR certificate** (Worldwide Developer Relations, **G4**) from
   Apple's certificate authority page, e.g. `AppleWWDRCAG4.cer`.
5. **Find your Team ID** (10 characters) under *Membership* in the developer account.
6. **Start the server with these settings:**

   ```bash
   WALLET_PASS_TYPE_ID=pass.health.risingstar.card \
   WALLET_TEAM_ID=ABCDE12345 \
   WALLET_P12=/path/to/pass.p12 \
   WALLET_P12_PASSWORD='your export password' \
   WALLET_WWDR=/path/to/AppleWWDRCAG4.cer \
   npm run demo
   ```

Open the wallet card on an iPhone (Safari) and tap **Add to Apple Wallet**. The pass shows
the person's name, date of birth, top allergies and expiry, with the card's QR code. If the
card is cancelled in the app, the QR code stops working straight away. The pass stays on the
phone until it's deleted, but scanning it opens nothing. Pushing pass updates (to grey out a
cancelled pass) needs Apple's pass web service, which comes later.

## Before launch

- Apple's guidelines require the **official "Add to Apple Wallet" badge** artwork. The
  prototype uses a look-alike button; swap in Apple's badge from the Apple Wallet marketing
  guidelines page.
- Keep the `.p12` and its password out of the repository: use a secrets manager in hosting.
- Google Wallet has a similar program (Google Wallet API issuer account) if Android support
  is wanted.
