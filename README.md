# CrewLAN Connect

Bitfocus Companion module for CrewLAN Connect.

The module binds to exactly one CrewLAN connection through its token; the connection acts for an entity, for a status indicator or for the Workspace. It speaks the integration API `/api/v2` where the workspace serves it — `GET /api/v2` answered `404`, or answered with a success that is no v2 description (an HTML page or another body), means the Public API v1; any refusal on it fails the connection as every request does — and keeps to one API per connection. For an entity it can set the entity's status, set the status indicators CrewLAN lets it set, dismiss current alerts, run and stop workspace macros (stopping over `/api/v2` alone), work its Intercom — Global Talk in push or latch mode, the Output and Input mutes, a Talk and a Mute per group, a direct call's Answer, Talk and Hang up — operate Presenter's displays as a remote (take control, choose and show layouts, write a display's text, countdown, switch, notices and image fields) where CrewLAN offers it, and expose live feedback/variables from the CrewLAN event stream; for a status indicator it sets that indicator's status; for the Workspace it runs and stops the public macros and operates Presenter's displays. Over the Public API v1 it keeps statuses, macros, alerts and the one Global Talk and Output.

Over `/api/v2` the module follows what CrewLAN says the connection may do, never a rule of its own about owners, permission levels or the target's kind: `GET /api/v2` answers the requests it may make and the status indicators it may set, with the statuses for each, and the event stream's `offer` record says them again when they change; until a stream has written one — a CrewLAN that writes none included — every read of the snapshot reads `GET /api/v2` again first, and a read the offer held that CrewLAN refuses `403` reads it again and the snapshot once more before the connection fails. A request the offer does not hold is never sent — it is refused before, with a log line —, its presets are left out, and a placed button that sends it greys through its readiness feedback, which knows the button's actions from Companion's action subscriptions. The snapshot's `entity.kind` and `entity.attends`, and the stream's `attendance` record, say what the connection acts for and whether it attends now, so the buttons grey and return within about a second. Of the statuses, it offers the entity those for everyone and its own, as each status's `entityId` says, since CrewLAN refuses it another entity's own.

A direct call has four ready-made buttons: _Answer_ answers the call ringing the entity, _Talk (push)_ and _Talk (latch)_ talk in the active call, and _Hang up_ ends the active call or cancels the entity's own call while it still rings. Global Talk and the group Talk buttons keep working during a call; CrewLAN lets the call's Talk go when one of them is held, and the other way round.

Macro buttons are generated from whatever CrewLAN publishes, in the same way status buttons are. A CrewLAN without macro support answers 404 on the Public API v1's macro collection, which the module treats as "no macros" rather than as a failure, so the connection still comes up.

## Configuration

- `Address`: for example `http://192.168.1.20:4848`
- `Connection token`: generated in CrewLAN for the entity that should be controlled
- `Poll fallback interval`: HTTP refresh interval used while the live event stream is unavailable; while the stream is connected the module reconciles every 30 s, or at this interval when it is set longer

See [companion/HELP.md](companion/HELP.md) for the user-facing documentation.

## Development

```sh
yarn install
yarn lint            # eslint, using the shared Bitfocus config
yarn check:types     # type-check the sources and the tests
yarn test            # node:test suite (tests/)
yarn build           # type-check and emit dist/
yarn dev             # rebuild on change while Companion runs the module
yarn package         # build the distributable .tgz with companion-module-build
```

`yarn format` formats the repository with the shared Bitfocus Prettier config, and commits run `lint-staged` through a Husky pre-commit hook.

`scripts/module-version.mjs` derives the release tag and the release asset name from the version in `package.json`. It is repository tooling, is never packaged into the module, and is covered by `tests/versioning.test.ts`. Why it exists at all is explained next.

### Why there is a second distribution channel

The Bitfocus module store is this module's channel: Bitfocus approved the module, and Companion
users install it from the store. A version reaches the store once Bitfocus has reviewed it, so
every release is also published as the `.tgz` that `yarn package` produces, which Companion imports
by hand.

**Both channels carry the same version number.** The full SemVer in `package.json` is the only
version written by hand anywhere in this repository:

- `companion-module-build` stamps it into `companion/manifest.json`, which is why the checked-in
  manifest keeps the `0.0.0` placeholder — there is no second number that could drift.
- the git tag is `v<version>`, matching the tags this repository already carries.
- the downloadable asset is `crewlan-connect-<version>.tgz`, which is the file `yarn package`
  emits, so nothing is renamed on the way to the download page.

`module-version.mjs` reads that number out of `package.json` instead of taking it as an argument,
so a release cannot be tagged or published under a version that differs from the one Companion
reports:

```sh
node scripts/module-version.mjs set-package-version 2.0.0
node scripts/module-version.mjs read-package-version   # 2.0.0
node scripts/module-version.mjs release-tag            # v2.0.0
node scripts/module-version.mjs package-asset          # crewlan-connect-2.0.0.tgz
```

The `.tgz` carries the store's version, not a parallel product: the store is the channel users are
pointed at.

## Deviations from the module template

The repository is the Bitfocus TypeScript module template at its commit `d62230e`, on Node 22 and
`@companion-module/base` 2.0.4; the template's later move to Node 26 and `@companion-module/base`
2.1 is not taken up here. `.gitattributes`, `.prettierignore` and
`.yarnrc.yml` carry no changes of substance — the latter two differ only where `yarn format`
normalised them. Two more files differ by one edit each, both of them trivial but neither of them
nothing: `.gitignore` keeps every template entry and appends a `# module-specific` section for
`*.tsbuildinfo`, which is the shape review item C5 asked for, and `tsconfig.json` drops the
template's commented-out `jest` hint from its `types` array.

`package.json` keeps every field, script and `lint-staged` rule the template defines. Beyond this
module's own name, version and repository URL, three entries differ on purpose:

- `@companion-module/base` is `~2.0.4`, where the template pins the exact `2.0.4`. The range picks
  up a framework patch release without a commit here and cannot cross into `2.1`.
- `eslint` is `^10.2.0`, where the template is still on `^9.39.4`. The shared
  `@companion-module/tools` config runs on the ESLint 10 line without changes and `yarn lint` is
  clean on it.
- `check:types` and `test` scripts and the `tsx` devDependency are additions for the test suite,
  which the template does not ship.

Two config files differ as well, and this is why:

- **`tsconfig.build.json`** adds `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`. The
  first is **required, not a preference**: `ModuleConfig` has an optional field for the legacy token
  and must extend `JsonObject`, and without the flag that optional field does not satisfy
  `JsonObject`'s index signature. Removing it fails `yarn build` with two `TS2411` errors in
  `src/config.ts`. The second only tightens type-checking and cannot weaken the build.
- **`eslint.config.mjs`** layers two overrides onto `generateEslintConfig(...)`, both scoped to
  `tests/**`: `node:test`'s `describe()`/`it()` return promises that are intentionally not awaited,
  and `eslint-plugin-n` cannot resolve the plain `.mjs` release helper that `versioning.test.ts`
  imports. This is the shape the v1.1.0 module review asked for. The shared Bitfocus config stays
  the single source of rules for `src/`.

One file is an addition: `tests/tsconfig.json` holds the type-check for the test suite.

`.github/workflows/node.yaml` is a template file this repository edits, in two ways. The
commented-out test job is enabled and runs `yarn check:types` alongside `yarn test`, and the
`Prepare Environment (For template repository)` step is removed — that step is guarded by
`contains(github.repository, 'companion-module-template-')` and the template's own comment says to
delete it in a real module.

`LICENSE` carries the maintainer's copyright line instead of the template's. The licence text itself
is the unmodified MIT text the manifest and `package.json` declare.

## Architecture

- `src/main.ts` — the Companion instance: connection lifecycle, event stream, polling, state and publishing.
- `src/api.ts` — the CrewLAN Public API v1 client: deadlines, error classification and the incremental event-stream parser.
- `src/api-v2.ts` — the CrewLAN integration API v2 client: the `GET /api/v2` probe that decides which API a connection speaks, the offer that decides which requests it sends, the snapshot, the requests and the event stream, translated into the Public API v1's shapes the rest of the module reads.
- `src/presenter.ts` — Presenter as a remote: the wire ids and events it uses, the pure reading of a display (who controls it, what it shows, a countdown's time left) and the table its actions are built from.
- `src/guards.ts` — runtime type guards applied to every payload at the API boundary.
- `src/button-style.ts` — the shared colour and label maths behind status and macro buttons, and the offline grey every preset's base style carries.
- `src/actions.ts`, `src/feedbacks.ts`, `src/variables.ts`, `src/presets.ts`, `src/config.ts`, `src/upgrades.ts` — the Companion surface.
