# BanguChat

Anonymous text chat with strangers, Omegle style. Pick a topic, get paired with one stranger, press Next for another.

## Firebase setup
1. Realtime Database: create it in **Singapore (asia-southeast1)** for the lowest delay in South Asia, then uncomment
   `firebaseConfig.databaseURL` in `app.js` and paste your database URL.
2. Publish `database.rules.json` (Realtime Database → Rules).
3. Authentication → Sign-in method → enable **Anonymous**.
