# ULM phone app

The same ULM as the web app, for iPhone and Android. Built with Expo (SDK 58, React Native, expo-router), as a **dev build** (`expo-dev-client`, not Expo Go).

It uses the same Supabase project and the same account as the web. Every read and write is made as the signed-in user, so the same row rules apply (your own rows only). The few jobs that need the server (AI, keys) go to the web app's phone routes with the user's own sign-in token.

## Set up

1. `mobile/.env` (never committed) holds the public values the web pages also carry:
   ```
   EXPO_PUBLIC_SUPABASE_URL=...
   EXPO_PUBLIC_SUPABASE_ANON_KEY=...
   EXPO_PUBLIC_ULM_URL=https://ulm-gamma.vercel.app
   ```
2. `npm install` in `mobile/`.

## Run

- Start the dev server for the dev app: `npm run dev` (that is `expo start --dev-client`). It prints a link and a QR code; open it with the ULM dev app on the phone.
- Typecheck: `npm run typecheck`. Lint: `npm run lint`.

## Build the dev app

The dev app itself (the thing installed on the phone) is built once, and again only when a native package changes:
- Android, on this Mac: `npx expo run:android` (needs the Android SDK and Java), or with EAS: `npx eas-cli build --profile development --platform android`.
- iPhone: `npx expo run:ios --device` (needs Xcode and an Apple account), or EAS: `npx eas-cli build --profile development --platform ios`.

## The web app is not changed

The web's TypeScript, lint and test settings skip `mobile/`, and the web deploy does not upload it.
