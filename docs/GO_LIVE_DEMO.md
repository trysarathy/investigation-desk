# Make the live demo work: what only Aashmiin can set

The live app is the Vercel project **clearline-app** (app.clearlineconnect.org). Claude never changes its settings.
Names only here: never paste a key into a chat, a document or GitHub. About 20 minutes, plus the build of the sample data.

## 1. Add the settings in Vercel

1. Open vercel.com and sign in. Open the project **clearline-app**.
2. Open **Settings**, then **Environment Variables** (Vercel sometimes moves menu names).
3. For each row below: type the name exactly, paste the value, choose **Production**, save. Mark keys as **Sensitive**.
4. Open **Deployments**, open the newest one, choose **Redeploy**. New settings only work after a redeploy.

If a name is already there, leave it unless the row says to change it.

| Name | Value | What it turns on | Needed for |
|---|---|---|---|
| `CLEARLINE_CHAIN_LIVE` | `1` | Real, read-only chain reads. Without it "Try a real wallet" says it is not switched on | Try a real wallet |
| `ETHEREUM_RPC_URL` | Your Ethereum provider's private web address (it usually contains your key, so mark it Sensitive) | Reading USDC and USDT on Ethereum | Try a real wallet (0x addresses) |
| `TRONGRID_API_KEY` | Your key from trongrid.io (Sensitive) | Reading USDT on Tron | Try a real wallet (T addresses) |
| `CLEARLINE_CLIENT_IP_HEADER` | `x-real-ip` | Limits per visitor's network. Vercel sets this header itself and overwrites what a visitor sends ([Vercel docs](https://vercel.com/docs/headers/request-headers), read 22 Dec 2026). Without it, only the per-session and all-visitors limits work | Protecting your chain quota. Do not use this value if another proxy is put in front of Vercel |
| `CLEARLINE_PLATFORM_CONSOLE` | `1` | The console at `/control/platform`, for platform operators only | Making the sample company (step 2) |
| `CRON_SECRET` | A long random text (Sensitive) | Background jobs: the sample company is built without a browser tab open | Step 2 |

Optional, later:

| Name | Value | What it turns on |
|---|---|---|
| `CLEARLINE_SELF_SIGNUP` | `1` | "Create a workspace" on the sign-in page. It also needs an e-mail sender (`RESEND_API_KEY`, `CLEARLINE_EMAIL_FROM`) or Google sign-in (`CLEARLINE_GOOGLE_CLIENT_ID`, `CLEARLINE_GOOGLE_CLIENT_SECRET`). Read `docs/self-serve/SIGN_UP.md` first |
| `CLEARLINE_UPLOAD_KEY` | 32 random bytes in base64 (Sensitive). On a Mac, open Terminal and run `openssl rand -base64 32`. Keep a copy in your password manager: files stored with it cannot be read without it | File uploads for real companies. Without it every upload is refused. Leave it alone if it is already set |
| `CLEARLINE_UPLOAD_STORE` | `postgres` | Keeps uploaded files, encrypted, in the database. Vercel has no lasting disk. Set it together with the key |
| `CLEARLINE_PUBLIC_DEMO` | `0` | Switches the public demo **off**. Leave it out to keep the demo on |
| `CLEARLINE_CHAIN_BASE` and `BASE_RPC_URL` | `1`, and your Base provider's address (Sensitive) | Base USDC syncing for real workspaces. Not needed for the demo |
| `CLEARLINE_CHAIN_ARBITRUM_ONE` and `ARBITRUM_ONE_RPC_URL` | `1`, and your Arbitrum One provider's address (Sensitive) | Arbitrum One USDC syncing for real workspaces, the same way as Base (B117). Not needed for the demo; adding an Arbitrum One wallet in the app also waits for your go-ahead |
| `CLEARLINE_CHAIN_STREAM_ETHEREUM` | `1` | Ethereum USDC and USDT followed continuously for real workspaces, like Base (B118). Uses the `ETHEREUM_RPC_URL` that chain checks already use. Not needed for the demo |
| `CLEARLINE_CHAIN_STREAM_TRON` | `1` | TRON USDT followed continuously for real workspaces, like Base (B172), instead of only when a payment is checked. Uses the `TRONGRID_API_KEY` that chain checks already use. Not needed for the demo |
| `CLEARLINE_CHAIN_SOLANA` and `SOLANA_RPC_URL` | `1`, and your Solana provider's address (Sensitive) | "Try a real wallet" also reads Solana addresses (USDC), once, saving nothing (B183). Optional for the demo: without them a Solana address is told plainly that Solana is not switched on. Use a dedicated provider: Solana's docs say its public addresses "are not intended for production applications" and cap them at 40 requests per 10 seconds per method (https://solana.com/docs/core/clusters, read 25 Dec 2026) |
| `CLEARLINE_CHAIN_STREAM_SOLANA` | `1` | Solana USDC followed continuously for real workspaces (B174). Only works together with `CLEARLINE_CHAIN_SOLANA` and `SOLANA_RPC_URL`. Not needed for the demo; best left off until one real busy wallet has been read once to see what it costs your provider |
| `CLEARLINE_CHAIN_POLYGON` and `POLYGON_RPC_URL` | `1`, and your Polygon provider's address (Sensitive) | Polygon USDC syncing for real workspaces, the same way as Base (B119). Not needed for the demo; adding a Polygon wallet in the app also waits for your go-ahead |

**Do not set** `CLEARLINE_XERO_POSTING`: real Xero posting stays off until you sign off F2.

## 2. Prepare the sample company (once)

The public demo shows the finished sample company. Until there is one, "Open demo" says it is still being prepared.

1. Sign in with your own account and open `/control/platform`. If it says "not found", your account is not a platform operator or the console setting is missing.
2. Find **Sample company (Sample · fictional data)**.
3. Which button to press:
   - **None yet:** press **Create sample company**.
   - **It says "Still being prepared … (0 of 98 steps)"** (one made before 21 Dec 2026, with the earlier 30-day data) **or it says "Preparation stopped …":** press **Start a fresh sample company**. A new one (Kestrelbay, 60 days, four chains, 127 steps) is built; when it is ready it takes the old one's place and you are its Admin. The old one is retired, nothing is deleted. Do not press "Continue building" on the 98-step one: it can never finish and now says so.
   - **You only want the unfinished one gone:** press **Retire this one**, then **Create sample company**.
   - **It says "Ready" and you want new data:** press **Reset sample company**.
4. Wait until it says it is finished (it can take a while: the server builds it in short steps). You may close the tab if `CRON_SECRET` is set: the server keeps building. If a step stops, the red line under the company says which check failed, in plain words.

Do not upload real files into the sample company. What real people do there is hidden from demo visitors, but it is not the place for them.

## 3. Check it (5 minutes, in a private window)

1. app.clearlineconnect.org → **Open demo**. The strip says "Demo workspace · sample data".
2. Click through Overview, Transactions, Exceptions, Reconciliation.
3. **Wallets → Try a real wallet**: paste a public address, choose 1 day, press **Read transfers**. This is the first read of a real chain: compare one transfer with Etherscan or Tronscan before showing a prospect.
4. **Leave the demo**: the sign-in page comes back.

If something fails, note the page, the time and the words on the screen. Never send a key.
