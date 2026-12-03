# Setup guide: Google sign-in and emailed sign-in codes

For the founder, click by click. You create the accounts and keys yourself; nothing here was created for you.
Until you add the settings in Vercel, app.clearlineconnect.org keeps working exactly as today (email + password).

> Screens and menu names change from time to time. If a button is named slightly differently, look for the nearest
> match. Values that matter (URLs, record names) must be copied exactly.

---

## A. Google: "Sign in with Google"

### A1. Create the project
1. Go to <https://console.cloud.google.com> and sign in with the Google account that should own Clearline's Google setup.
2. At the top left, click the **project picker** (it shows a project name or "Select a project") → **New project**.
3. **Project name:** `Clearline`. Leave Organisation/Location as they are → **Create**.
4. Wait for the notification, then make sure the project picker shows **Clearline**.

### A2. Set up the consent screen (what people see when they click "Sign in with Google")
1. In the search bar at the top, type **Google Auth Platform** (older menus call it **APIs & Services → OAuth consent screen**) and open it.
2. If you see **Get started**, click it.
3. **App information:** App name `Clearline`; User support email: your address → **Next**.
4. **Audience:** choose **External** → **Next**.
5. **Contact information:** your address → **Next**.
6. Tick the agreement → **Continue** → **Create**.
7. Open **Branding** (left menu):
   - **Application home page:** `https://clearlineconnect.org`
   - **Application privacy policy link:** your privacy page on clearlineconnect.org (add one if you do not have it yet)
   - **Authorised domains** → **Add domain** → `clearlineconnect.org`
   - **Save**.
8. Open **Data access** (left menu) → **Add or remove scopes**. Tick only these three:
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
   - `openid`

   Then click **Update** → **Save**. Do not add any other scope.

### A3. Create the sign-in client
1. Open **Clients** (left menu; older menus: **Credentials → Create credentials → OAuth client ID**) → **Create client**.
2. **Application type:** **Web application**. **Name:** `Clearline web`.
3. **Authorised JavaScript origins** → **Add URI** → `https://app.clearlineconnect.org`
4. **Authorised redirect URIs** → **Add URI** → exactly:

   ```
   https://app.clearlineconnect.org/api/auth/callback/google
   ```
5. **Create**. A box shows the **Client ID** and the **Client secret**. Copy both now (or click **Download JSON**).
   Google may not show the secret again. Keep it private: never email it or paste it into a chat.

### A4. Publish the app
1. Open **Audience** (left menu). Under **Publishing status** it says **Testing**.
2. Click **Publish app** → **Confirm**. The status becomes **In production**.
3. Because Clearline asks only for email, profile and openid, Google does not require an app review. Without this
   step, only test users you list could sign in.

### A5. Paste the two values into Vercel (Production only)
1. Go to <https://vercel.com> → project **clearline-app** → **Settings** → **Environment Variables**.
2. Add `CLEARLINE_GOOGLE_CLIENT_ID`:
   - **Key:** `CLEARLINE_GOOGLE_CLIENT_ID`
   - **Value:** the Client ID
   - **Environments:** tick **Production** only. Untick Preview and Development.
   - Turn on **Sensitive** if offered.
   - **Save**.
3. Add `CLEARLINE_GOOGLE_CLIENT_SECRET` the same way, with the Client secret as the value and **Production** only.
4. New settings take effect at the next deployment. Either merge the PR (that deploys) or go to **Deployments** →
   the newest **Production** deployment → **⋯** → **Redeploy**.
5. Check: open <https://app.clearlineconnect.org/control/sign-in>. A **Sign in with Google** button appears.

---

## B. Resend: "Email me a sign-in code" and invitation emails

### B1. Sign up
1. Go to <https://resend.com> → **Sign up**, using your own email.
2. The free plan is enough for a pilot. Its limits were about 100 emails a day and 3,000 a month when this was
   written; check the current figures on Resend's pricing page.

### B2. Add the domain
1. In Resend: **Domains** → **Add Domain**.
2. **Name:** `clearlineconnect.org`. **Region:** keep the default (or pick the region closest to most users) →
   **Add**.
3. Resend now shows a table of DNS records. Keep this page open: the values in your table are the ones that count.

### B3. Add the records at GoDaddy
1. Go to <https://dcc.godaddy.com> → **My Products** (or **Domains**) → **clearlineconnect.org** → **DNS**
   (sometimes **Manage DNS**).
2. For each row in Resend's table, click **Add New Record** and copy the type, name, value and priority across.
   In GoDaddy's **Name** field, type only the part before `.clearlineconnect.org`; GoDaddy adds the domain itself.
   They normally look like this:

| Type | Name (in GoDaddy) | Value | Priority | TTL |
|---|---|---|---|---|
| MX | `send` | `feedback-smtp.us-east-1.amazonses.com` (the region in Resend's table; copy it exactly) | `10` | 1 hour (default) |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` | – | 1 hour |
| TXT | `resend._domainkey` | `p=MIGfMA0G…` (a long key unique to your domain; copy the whole value from Resend) | – | 1 hour |
| TXT (recommended) | `_dmarc` | `v=DMARC1; p=none;` | – | 1 hour |

3. Things to watch:
   - These records sit on the `send` subdomain, so they do not change any email you already receive at
     clearlineconnect.org.
   - Do not delete or edit existing records.
   - If a `_dmarc` TXT record already exists, keep it and skip that row.
   - Paste the DKIM value as one line with no spaces or quotes added.

### B4. Check that they are verified
1. Back in Resend → **Domains** → **clearlineconnect.org** → **Verify DNS Records** (or **Verify**).
2. Each row turns from **Pending** to **Verified**. This usually takes minutes but can take up to 72 hours. When the
   domain shows **Verified**, you are done.
3. If a row stays **Failed**, compare the Name and Value in GoDaddy with Resend's table character by character.
   The most common mistake is typing `send.clearlineconnect.org` instead of `send` in the Name field.

### B5. Create the API key and paste it into Vercel
1. Resend: **API Keys** → **Create API Key**.
   - **Name:** `clearline-app production`
   - **Permission:** **Sending access**
   - **Domain:** `clearlineconnect.org`
   - **Add**.
2. Copy the key (it starts with `re_`). Resend shows it only once.
3. Vercel → **clearline-app** → **Settings** → **Environment Variables** → add:
   - **Key:** `RESEND_API_KEY`
   - **Value:** the key
   - **Environments:** **Production** only
   - Turn on **Sensitive**.
   - **Save**.
4. Optional: add `CLEARLINE_EMAIL_FROM` = `Clearline <no-reply@clearlineconnect.org>` (Production only). This is
   already the default.
5. Redeploy as in A5.4.
6. Check:
   - The sign-in page shows **Email me a sign-in code**.
   - Request a code for your own address; it arrives from no-reply@clearlineconnect.org within a minute.
   - From now on, invitations are emailed automatically. The console still shows a copy-link option.

---

## C. What not to do
- Do not add these settings to **Preview** or **Development**. Preview deployments use another web address, and
  Google would refuse their redirect.
- Do not share the Client secret or the Resend key, and do not commit them anywhere. If one leaks:
  - **Google:** Google Auth Platform → **Clients** → your client → add a new secret, then delete the old one.
  - **Resend:** **API Keys** → delete the key and make a new one.
  - Then update Vercel and redeploy.
- Removing a setting from Vercel and redeploying turns that sign-in method off again. Email + password keeps working.
