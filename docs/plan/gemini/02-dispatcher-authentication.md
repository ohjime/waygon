# Milestone 1 · Dispatcher Admin authentication

[Open the local app](http://127.0.0.1:8190/) · [Run instructions](../../../README.md) · [Decisions](tech-decisions.md) · [Sign-in preview](figures/dispatcher-sign-in.png)

Sign in, refresh Home, then sign out. **The form remembers what you are typing. The session tells the app whether you are signed in.** Refreshing clears the form state, but Go can still recognize the browser's session cookie.

## Follow one sign-in

```mermaid
sequenceDiagram
    actor D as Dispatcher
    participant R as React
    participant G as Go API
    participant S as PostgreSQL
    R->>G: GET /api/auth/session
    G-->>R: 401 when signed out
    D->>R: Submit email and password
    R->>G: POST /api/auth/login
    G->>S: Read dispatcher account
    G->>G: Verify password
    alt Accepted
        G->>S: Store session digest and expiry
        G-->>R: 200 with identity and HttpOnly cookie
        R-->>D: Show Home
        D->>R: Refresh
        R->>G: GET /api/auth/session with cookie
        G->>S: Check digest and expiry
        G-->>R: 200 with identity
        R-->>D: Show Home again
        D->>R: Sign out
        R->>G: POST /api/auth/logout
        G->>S: Remove session
        G-->>R: 204 and clear cookie
        R-->>D: Show sign-in across tabs
    else Incorrect credentials
        G-->>R: 401
        R-->>D: Clear password and allow retry
    end
```

## Where the Flutter BLoC ideas went

| Responsibility | Flutter example | This application |
| --- | --- | --- |
| Edit and submit the form | LoginBloc or LoginCubit | [LoginForm.tsx](../../../src/dispatcher/src/features/auth/LoginForm.tsx) and [login.ts](../../../src/shared/features/auth/login.ts) |
| Ask the backend about credentials and identity | AuthenticationRepository | [Core auth repository](../../../src/shared/core/repositories/auth.ts) |
| Select the signed-in or signed-out screen | AuthenticationBloc or AppBloc | [App.tsx](../../../src/dispatcher/src/app/App.tsx) |
| Verify identity and revoke access | Authentication provider | Go [login](../../../src/server/src/features/auth/login.go) and [session](../../../src/server/src/features/auth/session.go) handlers |

References include the [archived Flutter Login tutorial](https://github.com/felangel/bloc/blob/e35d71ac2c5894c5d2061e0cde9046763c76814b/docs/src/content/docs/tutorials/flutter-login.mdx), [example source](https://github.com/felangel/bloc/tree/e35d71ac2c5894c5d2061e0cde9046763c76814b/examples/flutter_login) and [current Firebase Login tutorial](https://bloclibrary.dev/tutorials/flutter-firebase-login/). The classic example simulates authentication. Go checks a provisioned account here.

## Review checklist

1. **Syntax, types and dependencies.** Run `make test` for Go formatting, vet, race detection, TypeScript, [server](../../../src/server/README.md) and [dispatcher](../../../src/dispatcher/README.md) boundaries and the [form tests](../../../src/dispatcher/test/state.test.ts). Use `make lint` to check both source layouts and their imports.
2. **Independent tests.** [Gemini](../../../src/server/test/auth_gemini_test.go) checks expiry. [Claude](../../../src/server/test/auth_claude_test.go) checks throttling. [Codex](../../../src/server/test/auth_http_test.go) checks session persistence, malformed requests, cross-site rejection, repeat provisioning and revoked-cookie replay. Review the expected behavior before accepting generated code.
3. **Simplicity and efficiency.** Confirm authentication uses three API calls, one form reducer and one session state. The browser handles the cookie. The [image](../../../docker/Dockerfile) runs one Go process with compiled React files. Check the combined 1 GB budget for the running Go and PostgreSQL services with `make stats`.
4. **Cosound comparison.** Keep the [root Makefile convention](https://github.com/ohjime/cosound/blob/main/Makefile). Unlike [Cosound's server-rendered login](https://github.com/ohjime/cosound/blob/main/src/server/src/login/views.py), the dispatcher owns the screens in a separate application.
5. **BLoC comparison.** Trace the three React responsibilities above. Verify that an unavailable server offers Retry and a rejected password lets the user edit the form.
6. **Run it.** Use `make check` for the [browser and restart checks](../../../test/README.md). Reproduce any disagreement with a small failing test before changing the implementation.

**Local prototype only.** The proposed session lasts eight hours. Passwords use [Argon2id](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Go stores a digest of the session identifier. Public deployment, recovery, MFA, and final session policy remain open.
