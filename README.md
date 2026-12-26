# Open Wagon

Open Wagon is a dispatch platform prototype. The first milestone covers Dispatcher Admin sign-in, session recovery and sign-out.

## Implementations

| Branch | Stack | Scope |
| --- | --- | --- |
| [Go + React](https://github.com/ohjime/open-wagon/tree/go+react) | Go, SQLite, React and TypeScript | Dispatcher authentication in a single Docker container |

The default branch holds this overview. Each implementation branch contains its source, tests, architecture guides and setup instructions.

## Run Go + React locally

From a clone of this repository, run the following commands.

```sh
git switch go+react
make server
```

See the [implementation README](https://github.com/ohjime/open-wagon/blob/go+react/README.md) for prerequisites, local sign-in and verification.
