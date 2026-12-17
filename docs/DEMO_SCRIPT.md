# Demo walk-through (about 15 minutes)

Start fresh with `npm run seed` then `npm run demo`. Use two windows side by side: the
patient app on the left (narrow it to phone width) and the front desk on the right. A
private window works for a second sign-in. The password for every demo account is `risingstar-demo`.

## 1. The patient's inbox (Dana)

1. Sign in at <http://localhost:3000> as `dana@example.com`. The Inbox tab has a badge.
2. **Inbox → Authorization to release health information.** Fill it in, check both
   statements, type your name and **Sign form**. Under *Signed forms*, **Open copy (PDF)**.
3. Under *Updates to review*, **Add to record** for the A1c result. Prairie Valley sent it;
   it now appears in **Record → Lab results** labelled *Prairie Valley Clinic*.
4. Open the **Prairie Valley Clinic** message and reply.

## 2. The front desk's patient list (Prairie Valley Clinic)

1. Open <http://localhost:3000/desk> and choose **Clinic sign-in** (the Prairie Valley
   demo account is filled in).
2. **Patients**: Dana shows *1 new to upload* (a vitamin she added after the clinic's last
   download) and a new message.
3. Open Dana. **Record** shows only what's new; **Download FHIR R4** and the flag clears.
4. **Messages**: read Dana's reply and answer. **Consent forms**: send *Consent to
   treatment*. **Send to patient**: add a medication change and send it.
5. Back in Dana's app, the new form and update arrive in the Inbox (within about 20 seconds,
   or on reload).

## 3. Sharing and stopping

1. In Dana's app, **Share**: choose *Town Family Practice*, pick **1 month**, **Create QR code**.
2. On the desk, **Sign out**, sign in as `desk@townfamily.example`, open **Scan QR code**
   and scan or upload a screenshot of the QR. Dana now appears under **Patients**.
3. In Dana's app, **Activity → Who has access now** lists both clinics. **Stop sharing**
   with Town Family Practice; the desk loses access to Dana straight away.

## 4. Caregivers

1. Sign in as `ruth@example.com`. Home shows *1 caregiver request waiting*. Choose **View
   only** for Sam and **Approve**.
2. Sign in as `sam@example.com` and switch to Ruth (tap the name at the top right). Sam can
   read her record but there's no Share button or form signing.
3. As Dana, open **People**:
   - **Add a child**: try a date of birth over 18 years ago to see it refused, then a real child.
   - **Add a caregiver**: invite someone to Eli's record with full access.
   - **Connect to an adult's account**: send a request; it waits for their approval.

## 5. Provider notes

1. On the desk, signed in as Prairie Valley, open Dana → **Record** → **Everything** and
   **Read note** on her County Hospital *Emergency department note*: another clinic's note,
   readable here.
2. In Dana's app, **Record → Provider notes**: the notes show only a date and source. Tap
   **Ask County Hospital Emergency Room to release it** on the locked one.
3. On the desk, sign in as `desk@countyer.example` → **Note requests**. **Show note**, then
   **Release** one request and **Decline…** the other with a reason.
4. Back in Dana's app, the declined note shows the reason; the released one has **Read note**.
5. Switch to Eli: his well-child note from Prairie Valley was released earlier, so it opens.

## 6. Wallet card

Switch to Eli, open **Home → Wallet card**, **Create wallet card**. **Print card** works;
**Add to Apple Wallet** explains it needs Apple's certificate (see `APPLE_WALLET.md`).
