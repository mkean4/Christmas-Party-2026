KEANE / MORTON CHRISTMAS PARTY + CASINO 2026

FILES
- index.html: Party sign-in, draw spinner, screensavers and organiser Token Bank.
- casino.html: Guest Casino sign-in and Double or Nothing game.
- netlify/functions/api.js: Secure server-side API.
- netlify.toml: Netlify Functions routing.
- package.json: Firebase Admin SDK dependency.

IMPORTANT BEFORE DEPLOYING
1. Upload the CONTENTS of this folder to the root of the GitHub repository connected to Netlify. Keep the netlify folder and netlify.toml at the repository root.
2. In Netlify, open Site configuration / Environment variables and add:
   FIREBASE_DATABASE_URL = https://keane-morton-christmas-2026-default-rtdb.asia-southeast1.firebasedatabase.app
   FIREBASE_SERVICE_ACCOUNT_JSON = the COMPLETE service-account JSON file contents (keep private; never put it in HTML or GitHub)
   ORGANISER_PASSWORD = your organiser password (set it privately here)
   After adding variables, trigger a new deploy.
3. In Firebase Realtime Database > Rules, keep the database locked:
   {
     "rules": {
       ".read": false,
       ".write": false
     }
   }
4. Ensure the service account belongs to the Firebase project and has permission to administer Realtime Database. Download a new service-account key only from Firebase Project settings > Service accounts. Never send the JSON key in chat.
5. Once deployed, open the Party site at / and Casino at /casino.html.

HOW IT WORKS
- Each guest starts with 30 tokens (initialised the first time the API runs).
- Casino sign-in matches the name and raffle number entered on the Party sign-in sheet.
- Guest device session is remembered in that browser until logout or session expiry.
- Casino outcomes are generated on the server. A win adds the wager amount (a 2x total return); a loss subtracts the wager.
- Draw prizes are awarded by the server: when two people remain after a draw, the selected guest receives 15; when one remains, 30; the final person receives 50.
- Token Bank requires organiser login and supports positive or negative whole-number adjustments.
- Reset All clears sign-ins and draw results and resets everyone to 30 tokens.

NOTES
- The raffle number is a simple event identifier, not strong identity verification. Anyone who knows a guest's name and raffle number could sign in as them.
- Tokens have no cash value. No deposits or cash withdrawals are implemented.
- This first release uses a 50/50 win/loss chance.
- Do not publish the service-account JSON or organiser password in the repository.
