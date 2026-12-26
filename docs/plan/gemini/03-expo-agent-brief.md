# Open Wagon · Expo implementation brief

> Historical implementation brief. The [current Driver guide](../../../src/driver/README.md) covers the separate Driver account and the PostgreSQL lessons.

**Scope** · Create the first mobile shell in `src/driver`. For this milestone it mirrors the web dispatcher with the same local synthetic Dispatcher Admin account. There is no driver role yet. A person can sign in, see an otherwise blank Home, then sign out. No playground, rides, tracking, payments, maps SDK, permissions requests or additional features.

## Acceptance

- Given Expo Go on a physical iPhone on the same trusted Wi-Fi as the Mac, scanning a QR code opens the development app. A reload checks the Go session. A missing session shows the sign-in form. Unavailable servers show retry. Invalid credentials clear only the password. Disable repeat submissions. Failed logout keeps Home and offers retry. Successful logout returns to sign-in.
- Match the existing narrow dispatcher design, Royal Wagon branding, mint route artwork, colors, spacing, wording, reveal-password control, error messages, sign-out button and accessible touch targets. Use real native controls, safe areas, keyboard avoidance, scrolling on small screens, password autofill and dynamic text. No WebView, HTML or browser globals.
- Choose stable Expo SDK 58 for App Store Expo Go, React Native 0.88.2, TypeScript, Fast Refresh and the React Compiler. Use a single conditional session gate instead of route scaffolding for two mutually exclusive screens. Add lint, type checks, an iOS bundle check and a repeatable root launch command.
- Preserve the sibling monorepo applications and the independent Go server. One shared, platform-free TypeScript package supplies auth models, providers, repositories, session mapping and the login reducer to web and native. Keep HTTP details in the provider and transport. Bind a platform client in App. Main creates the dependencies once. No duplicate login logic.
- Use only the existing Go login, session and logout endpoints. No new Internet deployment. Keep Docker on loopback, use a restricted local development bridge for a phone. Never bundle passwords, credentials or vendor data. Local demo only, no real accounts.
- Include a Markdown guide with a wireless run recipe, concrete shared and changed examples, a sequence diagram, actual verification and remaining physical-device checks. Codex reviews and finishes the integration after the Gemini pass.

## Gemini Carbon High · native implementation

You are the Expo implementation agent. Work in the provided isolated directory. Your deliverable is actual files under `src/driver/src/`. Reference the read-only copy of the dispatcher under `src/dispatcher/src`. Use file editing tools directly. Do not run shell commands, package managers, git, network calls, or external tools. The integrator supplies dependency installation, shared package extraction, native client, Go bridge, tests and launcher separately. If a tool is unavailable, return complete file contents for that file.

1. Write `src/main.tsx` inside the driver app. Use Expo registerRootComponent, import only App and createRepositories from app internally. App is passed repositories from a single call to createRepositories at startup. Codex supplies `src/app/bootstrap.ts` exporting createRepositories() returning { auth: AuthRepository }. Do not implement bootstrap yourself.
2. Write `src/app/App.tsx` and any necessary `src/core/` (theme, context) and `src/features/auth/`, `src/features/home/` files. App composes features, owns session transitions, supplies a repository context, ignores stale session completions and renders native SafeAreaProvider. Only main sits loose inside src. Each feature may import itself, Core and its own shared feature. No sibling feature imports. Keep this small and clear.
3. Import AuthRepository, Session, User, Failure and restoredSession from `@open-wagon/shared/core/auth` as needed. The repository API matches the web copy. For the login reducer, import emptyLogin, loginReducer and canSubmit from `@open-wagon/shared/features/auth/login`. These packages will be supplied after the handoff. Do not reimplement them.
4. Use Expo, React, React Native, expo-status-bar, react-native-safe-area-context and react-native-svg only. Adapt LoginArtwork from the supplied source in native SVG. Follow the web style and copy closely. Keep the colors in Core. Use idiomatic strict TypeScript. No generated dependencies or unrelated features.
5. Summarize files and any unverified assumptions for Codex. Do not claim device tests.
