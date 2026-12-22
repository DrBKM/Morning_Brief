# Hisab: split expenses with friends

A free web app (GitHub Pages) with a Google Sheet as its database (Apps Script).
Groups, equal / exact / % / shares splits, balances, fewest-payments settle-up, UPI pay links,
share link with QR code, CSV download, and it installs on phones like an app.

## 1. Try it first (no setup)
Upload the files to a GitHub repo and turn on Pages. With `API_URL` empty the app runs in
**demo mode**: everything is saved only in that browser. Good for testing, not for sharing.

## 2. Connect your Google Sheet (to use it with friends)
1. Create a new Google Sheet, e.g. **Hisab data**. Open **Extensions → Apps Script**.
2. Delete what is there, paste `apps-script/Code.gs`, Save.
3. Choose `setup` in the function list → **Run** → allow access. Three tabs appear: groups, members, expenses.
4. **Deploy → New deployment → Web app**: Execute as **Me**, Who has access **Anyone** → Deploy. Copy the `/exec` URL.
5. In `index.html`, near the top of the script, set
   `const API_URL = 'https://script.google.com/macros/s/…/exec';`
6. Upload to GitHub. Your app is at `https://<your-user>.github.io/<repo>/`.

After changing `Code.gs`: **Deploy → Manage deployments → ✏️ → New version** (the URL stays the same).
After changing `index.html`: change `VERSION` in `sw.js` (e.g. `hisab-v2`) so installed phones update.

## 3. How friends use it
Create a group → **Share** tab → send the link (WhatsApp, copy, or QR). Anyone with the link can
see and add expenses in that group, so share it only with the group. Each person picks
"who are you" once on their phone.

## 4. Making it public: what to know
It works for public use, with these limits and duties:

| Topic | What it means |
|---|---|
| Google limits | Apps Script allows about 30 people using it at the same moment and has daily quotas. Fine for hundreds of casual users, not thousands. |
| Sheet size | A Google Sheet holds up to 10 million cells: roughly 500,000 expenses. Speed drops long before that because every request reads the tab. |
| Security | There are no accounts. A group link works like a password, so anyone who gets the link can edit that group. |
| Privacy and law | You would hold other people's names, UPI IDs and spending in your Google account. Publish a privacy note (the app has an About page you can edit), delete data on request, and follow India's DPDP Act 2023. |
| Name and branding | "Hisab" and the logo here are original. Do not copy Splitwise's name, logo or design. Check the name is free before promoting it. |
| Money | The app never moves money; "Pay by UPI" only opens the user's own UPI app. |

To grow beyond friends and friends-of-friends, move the backend to a real database with sign-in
(for example Firebase or Supabase). The page design and the maths can stay the same.
